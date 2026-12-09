"use client";

import Link from "next/link";
import {
  type FormEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { NextSchedule } from "@/src/publishing/contracts";
import { jsonCommand, ProjectRequestError, projectApi } from "./project-api";

type Row = { id: string; title: string; revision: number; nextSchedule?: NextSchedule | null };
type Listing = { data: Row[]; page: { nextCursor: string | null } };
type Action = { kind: "create" } | { kind: "rename" | "delete"; project: Row };
type PendingCommand = { key: string } & (
  | { kind: "create"; body: { title?: string } }
  | {
      kind: "delete";
      id: string;
      title: string;
      body: { expectedRevision: number; confirm: true };
    }
);
const rejectedCommandCodes = new Set([
  "NOT_FOUND",
  "VALIDATION_FAILED",
  "REVISION_CONFLICT",
  "PROJECT_DELETE_UNAVAILABLE",
  "IDEMPOTENCY_KEY_REUSED",
]);
const projectIdPattern = /^prj_[A-Za-z0-9_-]{16,64}$/;

async function sendCommand(command: PendingCommand, ownerId: string) {
  if (command.kind === "create") {
    const result = await projectApi<{ data: Row }>(
      "/api/projects",
      jsonCommand("POST", command.body, command.key, ownerId),
    );
    const id = result?.data?.id;
    if (typeof id !== "string" || !projectIdPattern.test(id))
      throw new Error("The project response is incomplete.");
    return id;
  }
  const result = await projectApi<unknown>(
    `/api/projects/${command.id}`,
    jsonCommand("DELETE", command.body, command.key, ownerId),
  );
  if (result !== undefined)
    throw new Error("The delete response is incomplete.");
}
const filters = [
  ["all", "All"],
  ["drafts", "Drafts"],
  ["ready", "Ready"],
  ["scheduled", "Scheduled"],
  ["published", "Published"],
  ["needs_attention", "Needs attention"],
];

function ProjectList({
  filter,
  choose,
  canDelete,
}: {
  filter: string;
  choose: (action: Action) => void;
  canDelete: boolean;
}) {
  const [rows, setRows] = useState<Row[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);

  const load = useCallback(
    async (next: string | null, signal: AbortSignal) => {
      setLoading(true);
      setError("");
      const query = new URLSearchParams({ filter });
      if (next) query.set("cursor", next);
      try {
        const result = await projectApi<Listing>(`/api/projects?${query}`, {
          signal,
        });
        if (signal.aborted) return;
        setRows((existing) =>
          next
            ? [
                ...existing,
                ...result.data.filter(
                  (row) => !existing.some((item) => item.id === row.id),
                ),
              ]
            : result.data,
        );
        setCursor(result.page.nextCursor);
      } catch (error) {
        if (!signal.aborted)
          setError(
            error instanceof ProjectRequestError
              ? error.message
              : "Could not load projects.",
          );
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    },
    [filter],
  );

  useEffect(() => {
    const abort = new AbortController();
    controller.current = abort;
    void load(null, abort.signal);
    return () => abort.abort();
  }, [load]);

  return (
    <div className="project-results" aria-busy={loading}>
      {error && <p role="alert">{error}</p>}
      {!rows.length && !error && (
        <p className="project-list-status" role="status">
          {loading ? "Loading projects…" : "No projects in this view."}
        </p>
      )}
      {rows.length > 0 && (
        <ul className="project-list">
          {rows.map((project) => (
            <li className="project-card" key={project.id}>
              <Link
                className="project-card-title"
                href={`/projects/${project.id}/idea`}
              >
                {project.title}
              </Link>
              {project.nextSchedule && (
                <Link
                  className="project-schedule-link"
                  href={`/projects/${project.id}/video?version=${project.nextSchedule.videoId}&publication=${project.nextSchedule.intentId}#instagram-publishing`}
                >
                  Scheduled{" "}
                  <time dateTime={project.nextSchedule.utc}>
                    {project.nextSchedule.localTime.replace("T", " ")} (
                    {project.nextSchedule.timezone}, UTC{project.nextSchedule.utcOffset})
                  </time>
                </Link>
              )}
              <div className="project-actions">
                <button
                  type="button"
                  className="navigation-link button-quiet"
                  onClick={() => choose({ kind: "rename", project })}
                >
                  Rename
                </button>
                <button
                  type="button"
                  className="navigation-link button-quiet-danger"
                  disabled={!canDelete}
                  onClick={() => choose({ kind: "delete", project })}
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {(cursor || error) && (
        <button
          className="navigation-link"
          type="button"
          disabled={loading}
          onClick={() => {
            const signal = controller.current?.signal;
            if (signal) void load(cursor, signal);
          }}
        >
          {error ? "Retry" : loading ? "Loading…" : "Load more"}
        </button>
      )}
    </div>
  );
}

function ProjectDialog({
  action,
  close,
  reload,
  receipt,
  remember,
  ownerId,
}: {
  action: Action;
  close: () => void;
  reload: () => void;
  receipt: PendingCommand | null;
  remember: (command: PendingCommand | null) => void;
  ownerId: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState(
    receipt?.kind === "create"
      ? (receipt.body.title ?? "")
      : action.kind === "rename"
        ? action.project.title
        : "",
  );
  const [pending, setPending] = useState(false);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || stale) return;
    setPending(true);
    setError("");
    setNeedsSignIn(false);
    try {
      if (action.kind === "rename") {
        const { id, revision } = action.project;
        await projectApi(
          `/api/projects/${id}`,
          jsonCommand(
            "PATCH",
            { title, expectedRevision: revision },
            undefined,
            ownerId,
          ),
        );
      } else {
        const command: PendingCommand =
          receipt ??
          (action.kind === "create"
            ? {
                kind: "create",
                key: crypto.randomUUID(),
                body: title.trim() ? { title } : {},
              }
            : {
                kind: "delete",
                key: crypto.randomUUID(),
                id: action.project.id,
                title: action.project.title,
                body: {
                  expectedRevision: action.project.revision,
                  confirm: true,
                },
              });
        if (!receipt) {
          try {
            remember(command);
          } catch {
            setError("Could not save the request for retry in this tab.");
            return;
          }
        }
        try {
          const projectId = await sendCommand(command, ownerId);
          remember(null);
          if (projectId) {
            window.location.assign(`/projects/${projectId}/idea`);
            return;
          }
        } catch (error) {
          if (
            error instanceof ProjectRequestError &&
            error.status < 500 &&
            error.code &&
            rejectedCommandCodes.has(error.code)
          ) {
            remember(null);
          } else {
            setNeedsSignIn(
              error instanceof ProjectRequestError && error.status === 401,
            );
            setError(
              error instanceof ProjectRequestError &&
                [401, 403].includes(error.status)
                ? error.message
                : "The result could not be confirmed.",
            );
            return;
          }
          throw error;
        }
      }
      reload();
      close();
    } catch (error) {
      const unresolved =
        !(error instanceof ProjectRequestError) || error.status >= 500;
      setStale(
        (action.kind === "rename" && unresolved) ||
          (error instanceof ProjectRequestError && error.status === 409),
      );
      setError(
        unresolved ? "The result could not be confirmed." : error.message,
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="project-dialog"
      aria-labelledby="project-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) close();
      }}
    >
      <h2 id="project-dialog-title">
        {action.kind === "create"
          ? "Create project"
          : action.kind === "rename"
            ? "Rename project"
            : "Delete project"}
      </h2>
      <form className="session-form" onSubmit={submit}>
        {action.kind === "delete" ? (
          <p>
            Delete “{action.project.title}”? Only empty projects can be deleted.
          </p>
        ) : (
          <label>
            Title
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={200}
              required={action.kind === "rename"}
              disabled={pending || !!receipt || stale}
            />
          </label>
        )}
        {error && (
          <p className="session-error" role="alert">
            {error}
          </p>
        )}
        <div className="project-actions">
          {!stale && (
            <button
              className={`navigation-link ${action.kind === "delete" ? "button-danger" : "primary-action"}`}
              type="submit"
              disabled={pending}
            >
              {pending
                ? "Working…"
                : receipt
                  ? "Retry same request"
                  : action.kind === "create"
                    ? "Create"
                    : action.kind === "rename"
                      ? "Rename"
                      : "Delete"}
            </button>
          )}
          <button
            className="navigation-link"
            type="button"
            disabled={pending}
            onClick={() => {
              if (stale) reload();
              close();
            }}
          >
            {stale ? "Refresh projects" : receipt ? "Close" : "Cancel"}
          </button>
          {needsSignIn && (
            <Link className="navigation-link" href="/sign-in">
              Sign in to retry
            </Link>
          )}
        </div>
      </form>
    </dialog>
  );
}

export function ProjectLibrary({ ownerId }: { ownerId: string }) {
  const [filter, setFilter] = useState("all");
  const [generation, setGeneration] = useState(0);
  const [action, setAction] = useState<Action | null>(null);
  const [receipt, setReceipt] = useState<PendingCommand | null>(null);
  const [storageReady, setStorageReady] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const storageKey = `videxplain:project-command:v1:${ownerId}`;
  useEffect(() => {
    try {
      const stored = window.sessionStorage.getItem(storageKey);
      setReceipt(stored ? (JSON.parse(stored) as PendingCommand) : null);
      setStorageReady(true);
    } catch {
      setStorageError(true);
    }
  }, [storageKey]);

  function remember(command: PendingCommand | null) {
    if (command)
      window.sessionStorage.setItem(storageKey, JSON.stringify(command));
    else window.sessionStorage.removeItem(storageKey);
    setReceipt(command);
  }

  function resume() {
    if (!receipt) return;
    setAction(
      receipt.kind === "create"
        ? { kind: "create" }
        : {
            kind: "delete",
            project: {
              id: receipt.id,
              title: receipt.title,
              revision: receipt.body.expectedRevision,
            },
          },
    );
  }
  const canStartCommand = storageReady && !receipt;
  return (
    <>
      <div className="project-toolbar">
        <label>
          Project status{" "}
          <select
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          >
            {filters.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="navigation-link primary-action project-create"
          disabled={!canStartCommand}
          onClick={() => setAction({ kind: "create" })}
        >
          New project
        </button>
      </div>
      {storageError && (
        <p role="alert">
          Could not load project request recovery for this tab.
        </p>
      )}
      {receipt && (
        <button className="navigation-link" type="button" onClick={resume}>
          {receipt.kind === "create"
            ? "Resume project creation"
            : "Resume project deletion"}
        </button>
      )}
      <ProjectList
        key={`${filter}:${generation}`}
        filter={filter}
        choose={setAction}
        canDelete={canStartCommand}
      />
      {action && (
        <ProjectDialog
          action={action}
          receipt={action.kind === "rename" ? null : receipt}
          remember={remember}
          ownerId={ownerId}
          close={() => setAction(null)}
          reload={() => setGeneration((value) => value + 1)}
        />
      )}
    </>
  );
}
