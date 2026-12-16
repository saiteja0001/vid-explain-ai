"use client";

import { useEffect, useState } from "react";
import { jsonCommand, projectApi, ProjectRequestError } from "./project-api";

type Receipt = {
  id: string;
  state: "running" | "completed" | "failed" | "unknown";
  storyboardId: string | null;
  errorCode: string | null;
  sourceDraftRevision: number;
};
type Command = { key: string; expectedDraftRevision: number };
type Entry = { id: string; title: string; stale: boolean };
const terminalRejection = new Set([
  "VALIDATION_FAILED",
  "NOT_FOUND",
  "REVISION_CONFLICT",
  "IDEMPOTENCY_KEY_REUSED",
  "STORYBOARD_ALREADY_EXISTS",
]);
const preAdmissionRejection = new Set([
  "INVALID_DRAFT",
  "VOICE_UNAVAILABLE",
  "PROVIDER_CONFIGURATION",
  "PROJECT_BUSY",
  "RATE_LIMITED",
]);
const messages: Record<string, string> = {
  STORYBOARD_INVALID:
    "The planning provider could not produce a storyboard that passed validation.",
  PROVIDER_RESPONSE_INVALID:
    "The planning provider returned an incomplete storyboard.",
  PROVIDER_OUTCOME_UNKNOWN:
    "The result could not be confirmed. You can start a new request.",
  PROVIDER_CONFIGURATION:
    "The planning provider could not use the configured storyboard model.",
  PROVIDER_AUTHORIZATION:
    "The planning provider denied access to the storyboard model.",
  PROVIDER_LIMIT:
    "The planning provider reached its usage limit. Try again later.",
  PROVIDER_UNAVAILABLE:
    "The planning provider is temporarily unavailable. Your draft is saved. Try generating the storyboard again in a few minutes.",
};

function readCommand(key: string): Command | null {
  const command = JSON.parse(sessionStorage.getItem(key) ?? "null");
  if (command === null) return null;
  if (
    typeof command.key !== "string" ||
    !Number.isInteger(command.expectedDraftRevision)
  )
    throw new Error("Invalid saved storyboard request.");
  return command;
}

function StoryboardHistory({
  base,
  featured,
}: {
  base: string;
  featured: string | null;
}) {
  const [rows, setRows] = useState<Entry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const otherVersions = rows.filter(({ id }) => id !== featured);

  async function load(next: string | null) {
    if (loading) return;
    setLoading(true);
    setError(false);
    try {
      const query = next ? `?cursor=${encodeURIComponent(next)}` : "";
      const result = await projectApi<{
        data: Entry[];
        page: { nextCursor: string | null };
      }>(`${base}/storyboards${query}`);
      setRows((current) => (next ? [...current, ...result.data] : result.data));
      setCursor(result.page.nextCursor);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <details
      onToggle={(event) => {
        if (event.currentTarget.open) void load(null);
      }}
    >
      <summary>Storyboard history</summary>
      {otherVersions.length > 0 && (
        <ul>
          {otherVersions.map((row) => (
            <li key={row.id}>
              <a href={`/storyboards/${row.id}`}>{row.title}</a>
              {row.stale && " · Earlier draft"}
            </li>
          ))}
        </ul>
      )}
      {loading && <p role="status">Loading storyboards…</p>}
      {error && <p role="alert">Could not load storyboard history.</p>}
      {!otherVersions.length && !loading && !error && !cursor && (
        <p>{featured ? "No other saved versions." : "No saved storyboards."}</p>
      )}
      {(cursor || error) && (
        <button
          className="navigation-link"
          type="button"
          disabled={loading}
          onClick={() => load(cursor)}
        >
          {error ? "Retry" : "Load more"}
        </button>
      )}
    </details>
  );
}

export function StoryboardGeneration({
  projectId,
  ownerId,
  revision,
  canGenerate,
  availableStoryboardId,
  workingStoryboardId,
  hasWorkingStoryboard,
  planStale,
}: {
  projectId: string;
  ownerId: string;
  revision: number;
  canGenerate: boolean;
  availableStoryboardId: string | null;
  workingStoryboardId: string | null;
  hasWorkingStoryboard: boolean;
  planStale: boolean;
}) {
  const storageKey = `videxplain:storyboard:v1:${ownerId}:${projectId}`;
  const [command, setCommand] = useState<Command | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [readError, setReadError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [checkedRevision, setCheckedRevision] = useState<number | null>(null);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const base = `/api/projects/${projectId}`;
  const running = receipt?.state === "running";
  const readyVersion =
    (receipt?.sourceDraftRevision === revision ? receipt.storyboardId : null) ??
    availableStoryboardId;
  const featured = workingStoryboardId ?? readyVersion;
  const allowNew =
    canGenerate &&
    !hasWorkingStoryboard &&
    !featured &&
    !running &&
    !needsRefresh &&
    !readError &&
    checkedRevision === revision;

  useEffect(() => {
    try {
      setCommand(readCommand(storageKey));
      setLoaded(true);
    } catch {
      setError("Could not load storyboard request recovery in this tab.");
    }
  }, [storageKey]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: The check button restarts receipt polling.
  useEffect(() => {
    if (!loaded || pending || command) return;
    const controller = new AbortController();
    let timer: number;
    async function read() {
      try {
        const { data } = await projectApi<{ data: Receipt | null }>(
          `${base}/storyboard-requests/latest`,
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        setReceipt(data);
        setCheckedRevision(revision);
        setReadError(false);
        if (data?.state === "running") timer = window.setTimeout(read, 2_500);
      } catch {
        if (!controller.signal.aborted) setReadError(true);
      }
    }
    void read();
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [base, command, loaded, pending, refresh, revision]);

  function remember(next: Command | null) {
    if (next) sessionStorage.setItem(storageKey, JSON.stringify(next));
    else sessionStorage.removeItem(storageKey);
    setCommand(next);
  }

  async function submit() {
    if (!loaded || pending || (!command && !allowNew)) return;
    const sent = command ?? {
      key: crypto.randomUUID(),
      expectedDraftRevision: revision,
    };
    if (!command) {
      try {
        remember(sent);
      } catch {
        setError("Could not save this request for retry in this tab.");
        return;
      }
    }
    setPending(true);
    setError("");
    setNeedsSignIn(false);
    try {
      const { data } = await projectApi<{ data: Receipt }>(
        `${base}/storyboards`,
        jsonCommand(
          "POST",
          { expectedDraftRevision: sent.expectedDraftRevision },
          sent.key,
          ownerId,
        ),
        80_000,
      );
      if (
        typeof data?.id !== "string" ||
        !/^job_[0-9a-f]{32}$/.test(data.id) ||
        data.sourceDraftRevision !== sent.expectedDraftRevision ||
        !["running", "completed", "failed", "unknown"].includes(data.state) ||
        (data.state === "completed" &&
          !/^stb_[0-9a-f]{32}$/.test(data.storyboardId ?? ""))
      )
        throw new Error("Invalid storyboard receipt.");
      setReceipt(data);
      if (data.state !== "running") remember(null);
    } catch (error) {
      if (
        error instanceof ProjectRequestError &&
        error.code &&
        (terminalRejection.has(error.code) ||
          (!command && preAdmissionRejection.has(error.code)))
      ) {
        if (error.code === "STORYBOARD_ALREADY_EXISTS") setNeedsRefresh(true);
        try {
          remember(null);
        } catch {
          setError("Could not update request recovery in this tab.");
          return;
        }
        setError(error.message);
      } else {
        setNeedsSignIn(
          error instanceof ProjectRequestError && error.status === 401,
        );
        setError(
          error instanceof ProjectRequestError
            ? error.message
            : "Could not confirm the request. Check it again to recover its result.",
        );
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <section
      className="idea-panel studio-card"
      aria-labelledby="storyboard-heading"
    >
      <h2 id="storyboard-heading">Storyboard</h2>
      {command ? (
        <button
          className="navigation-link primary-action"
          type="button"
          disabled={pending}
          onClick={submit}
        >
          Check storyboard request
        </button>
      ) : hasWorkingStoryboard ? (
        <a
          className="navigation-link primary-action"
          href={`/projects/${projectId}/storyboard`}
        >
          Open storyboard
        </a>
      ) : readyVersion ? (
        <a
          className="navigation-link primary-action"
          href={`/storyboards/${readyVersion}`}
        >
          Review storyboard
        </a>
      ) : needsRefresh ? (
        <button
          className="navigation-link"
          type="button"
          onClick={() => window.location.reload()}
        >
          Reload storyboard options
        </button>
      ) : (
        !running &&
        !readError && (
          <>
            {planStale && (
              <p>
                The idea changed. Create a storyboard for the updated idea or
                open an earlier version in the history.
              </p>
            )}
            <button
              className="navigation-link primary-action"
              type="button"
              disabled={!loaded || pending || !allowNew}
              onClick={submit}
            >
              {planStale ? "Create updated storyboard" : "Generate storyboard"}
            </button>
          </>
        )
      )}
      {(pending || running) && (
        <p role="status">
          {pending
            ? "Checking storyboard request…"
            : "Storyboard generation is in progress."}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {needsSignIn && (
        <a className="navigation-link" href="/sign-in">
          Sign in to recover
        </a>
      )}
      {readError && !command && (
        <button
          className="navigation-link"
          type="button"
          onClick={() => setRefresh(refresh + 1)}
        >
          Check latest storyboard
        </button>
      )}
      {receipt?.errorCode && !pending && (
        <p role="status">
          {messages[receipt.errorCode] ??
            "Storyboard generation is temporarily unavailable."}
        </p>
      )}
      <StoryboardHistory
        key={`${featured ?? ""}:${revision}`}
        base={base}
        featured={featured}
      />
    </section>
  );
}
