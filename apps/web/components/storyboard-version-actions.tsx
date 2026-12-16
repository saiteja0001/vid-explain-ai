"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";
import type { Plan } from "@/src/storyboards/contracts";
import { jsonCommand, projectApi, ProjectRequestError } from "./project-api";

type Owner = { projectId: string; ownerId: string };
type Request<T> = { key: string; body: T };
type Source = {
  id: string;
  contentHash: string;
  scenes: Pick<Plan["scenes"][number], "id" | "title">[];
};
type Receipt = {
  id: string;
  storyboardId: string | null;
  state: "running" | "completed" | "failed" | "unknown";
};
type HistoryItem = Receipt & {
  instruction: string;
  sourceStoryboardId: string;
  stage: "queued" | "running" | "done";
  errorCode: string | null;
};
type History = { data: HistoryItem[]; page: { nextCursor: string | null } };
const storyboardIdPattern = /^stb_[0-9a-f]{32}$/;
const rejectedCommand = new Set([
  "VALIDATION_FAILED",
  "NOT_FOUND",
  "REVISION_CONFLICT",
  "HASH_MISMATCH",
  "IDEMPOTENCY_KEY_REUSED",
  "SOURCE_CHANGED",
  "INVALID_SCENE",
  "INVALID_DRAFT",
  "STORYBOARD_REQUIRED",
  "PLAN_STALE",
  "VOICE_UNAVAILABLE",
  "APPROVAL_REQUIRED",
  "INPUT_TOO_LARGE",
  "REPEAT_ACK_REQUIRED",
  "SPEECH_ACK_REQUIRED",
  "JOB_NOT_CANCELLABLE",
  "IDEMPOTENCY_CONFLICT",
]);
const preAdmissionRejection = new Set([
  "PROJECT_BUSY",
  "RATE_LIMITED",
  "PROVIDER_CONFIGURATION",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function versionCommandStorageKey(owner: Owner, endpoint: string) {
  return `videxplain:version-command:v1:${owner.ownerId}:${owner.projectId}:${endpoint}`;
}

export function useVersionCommand<T extends object, Result>(
  owner: Owner,
  endpoint: string,
  validate: (data: unknown, body: T) => data is Result,
  url = `/api/projects/${owner.projectId}/${endpoint}`,
) {
  const storageKey = versionCommandStorageKey(owner, endpoint);
  const [command, setCommand] = useState<Request<T> | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    try {
      const stored = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
      if (
        stored &&
        typeof stored.key === "string" &&
        stored.body &&
        typeof stored.body === "object"
      )
        setCommand(stored as Request<T>);
      setReady(true);
    } catch {
      setError("Could not load request recovery in this tab.");
    }
  }, [storageKey]);

  async function run(body?: T) {
    if (!ready || busy || (!command && !body)) return;
    const sent = command ?? { key: crypto.randomUUID(), body: body as T };
    setBusy(true);
    setError("");
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(sent));
      setCommand(sent);
    } catch {
      setError("Could not save this request for recovery in this tab.");
      setBusy(false);
      return;
    }
    try {
      const { data } = await projectApi<{ data?: unknown }>(
        url,
        jsonCommand("POST", sent.body, sent.key, owner.ownerId),
      );
      if (!validate(data, sent.body))
        throw new Error("Invalid version command response.");
      sessionStorage.removeItem(storageKey);
      setCommand(null);
      return data;
    } catch (failure) {
      if (failure instanceof ProjectRequestError) {
        setError(failure.message);
        if (
          failure.code &&
          (rejectedCommand.has(failure.code) ||
            (!command && preAdmissionRejection.has(failure.code)))
        ) {
          try {
            sessionStorage.removeItem(storageKey);
            setCommand(null);
          } catch {
            setError("Could not clear the saved request in this tab.");
          }
        }
      } else {
        setError(
          "Could not confirm the request. Check the same request to recover its result.",
        );
      }
    } finally {
      setBusy(false);
    }
  }
  return { command, ready, busy, error, run };
}

type RevisionInput = {
  expectedDraftRevision: number;
  source: { kind: "storyboard"; id: string; hash: string };
  instruction: string;
  sceneId?: string;
};
const errorCopy: Record<string, string> = {
  QUEUE_EXPIRED: "The worker did not start this request before it expired.",
  ACCESS_DISABLED: "Studio access changed while this request was running.",
  PROVIDER_OUTCOME_UNKNOWN: "The provider outcome could not be confirmed.",
  SOURCE_CHANGED: "The source no longer matches the request.",
};

export function RevisionPanel({
  owner,
  source,
  revision,
  enabled,
}: {
  owner: Owner;
  source: Source;
  revision: number;
  enabled: boolean;
}) {
  const submit = useVersionCommand<RevisionInput, Receipt>(
    owner,
    "revisions",
    (data, body): data is Receipt =>
      isRecord(data) &&
      typeof data.id === "string" &&
      /^job_[0-9a-f]{32}$/.test(data.id) &&
      data.projectId === owner.projectId &&
      data.sourceDraftRevision === body.expectedDraftRevision &&
      (data.state === "completed"
        ? typeof data.storyboardId === "string" &&
          storyboardIdPattern.test(data.storyboardId)
        : typeof data.state === "string" &&
          ["running", "failed", "unknown"].includes(data.state) &&
          data.storyboardId === null),
  );
  const [instruction, setInstruction] = useState("");
  const [sceneId, setSceneId] = useState("");
  const [history, setHistory] = useState<History | null>(null);
  const [older, setOlder] = useState<HistoryItem[]>([]);
  const [historyError, setHistoryError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [paging, setPaging] = useState(false);
  const [next, setNext] = useState<string | null | undefined>(undefined);
  const url = `/api/projects/${owner.projectId}/revisions`;

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    let reading = false;
    async function read() {
      void refresh;
      if (document.hidden || reading || controller.signal.aborted) return;
      window.clearTimeout(timer);
      reading = true;
      try {
        const result = await projectApi<History>(url, {
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setHistory(result);
          setHistoryError(false);
          if (result.data.some(({ state }) => state === "running"))
            timer = window.setTimeout(read, 2_500);
        }
      } catch {
        if (!controller.signal.aborted) setHistoryError(true);
      } finally {
        reading = false;
      }
    }
    void read();
    document.addEventListener("visibilitychange", read);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", read);
    };
  }, [url, refresh]);

  async function loadOlder() {
    const cursor = next === undefined ? history?.page.nextCursor : next;
    if (!cursor || paging) return;
    setPaging(true);
    try {
      const result = await projectApi<History>(
        `${url}?before=${encodeURIComponent(cursor)}`,
      );
      setOlder((previous) => [...previous, ...result.data]);
      setNext(result.page.nextCursor);
    } catch {
      setHistoryError(true);
    } finally {
      setPaging(false);
    }
  }

  async function revise(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!submit.command && (!enabled || !instruction.trim())) return;
    const result = await submit.run({
      expectedDraftRevision: revision,
      source: { kind: "storyboard", id: source.id, hash: source.contentHash },
      instruction: instruction.trim(),
      ...(sceneId && { sceneId }),
    });
    if (result) {
      setInstruction("");
      setRefresh((value) => value + 1);
    }
  }

  const current = history?.data ?? [];
  const seen = new Set(current.map(({ id }) => id));
  const rows = [...current, ...older.filter(({ id }) => !seen.has(id))];
  const active = rows.some(({ state }) => state === "running");
  return (
    <section
      className="studio-card storyboard-fields version-panel"
      aria-label="Storyboard revision conversation"
    >
      <h2>Revision conversation</h2>
      {rows.length > 0 && (
        <ol className="revision-thread">
          {rows.map((row) => (
            <li key={row.id}>
              <p>{row.instruction}</p>
              {row.storyboardId ? (
                <a href={`/storyboards/${row.storyboardId}`}>
                  Review revised storyboard
                </a>
              ) : (
                <span role={row.state === "running" ? "status" : undefined}>
                  {row.state === "running"
                    ? row.stage === "queued"
                      ? "Queued for revision"
                      : "Revising storyboard"
                    : (errorCopy[row.errorCode ?? ""] ??
                      "The revision could not be completed.")}
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
      {(next === undefined ? history?.page.nextCursor : next) && (
        <button
          className="navigation-link"
          type="button"
          onClick={loadOlder}
          disabled={paging}
        >
          Load earlier revisions
        </button>
      )}
      {historyError && (
        <>
          <p role="alert">Could not load revision history.</p>
          <button
            className="navigation-link"
            type="button"
            onClick={() => setRefresh((value) => value + 1)}
          >
            Refresh conversation
          </button>
        </>
      )}
      <form className="storyboard-fields" onSubmit={revise}>
        <label>
          Revision scope
          <select
            value={sceneId}
            onChange={(event) => setSceneId(event.target.value)}
            disabled={!enabled || Boolean(submit.command) || submit.busy}
          >
            <option value="">Whole storyboard</option>
            {source.scenes.map(({ id, title }) => (
              <option value={id} key={id}>
                {title}
              </option>
            ))}
          </select>
        </label>
        <label>
          What should change?
          <textarea
            rows={3}
            maxLength={4_000}
            value={instruction}
            onChange={(event) => setInstruction(event.target.value)}
            disabled={!enabled || Boolean(submit.command) || submit.busy}
          />
        </label>
        <button
          className="navigation-link primary-action"
          type="submit"
          disabled={
            !submit.ready ||
            submit.busy ||
            (!submit.command && (!enabled || active || !instruction.trim()))
          }
        >
          {submit.busy
            ? "Sending…"
            : submit.command
              ? "Check revision request"
              : "Request revision"}
        </button>
        {submit.error && <p role="alert">{submit.error}</p>}
        {!enabled && (
          <p>
            Choose a current version or save your edits as a version to request
            a revision.
          </p>
        )}
      </form>
    </section>
  );
}

type DraftInput = {
  expectedDraftRevision: number;
  expectedContentHash: string;
};
export function SaveStoryboardVersion({
  owner,
  revision,
  hash,
  enabled,
  showNewVersion,
}: {
  owner: Owner;
  revision: number;
  hash: string;
  enabled: boolean;
  showNewVersion: boolean;
}) {
  const command = useVersionCommand<DraftInput, { storyboardId: string }>(
    owner,
    "storyboard-snapshots",
    (data): data is { storyboardId: string } =>
      isRecord(data) &&
      typeof data.storyboardId === "string" &&
      storyboardIdPattern.test(data.storyboardId),
  );
  async function save() {
    const response = await command.run({
      expectedDraftRevision: revision,
      expectedContentHash: hash,
    });
    if (response)
      window.location.assign(`/storyboards/${response.storyboardId}`);
  }
  if (!showNewVersion && !command.command && !command.error) return null;
  return (
    <div className="version-action">
      <button
        className="navigation-link primary-action"
        type="button"
        onClick={save}
        disabled={
          !command.ready || command.busy || (!command.command && !enabled)
        }
      >
        {command.busy
          ? "Saving version…"
          : command.command
            ? "Check save-version request"
            : "Save and review"}
      </button>
      {command.error && <p role="alert">{command.error}</p>}
    </div>
  );
}

type ApprovalInput = DraftInput & {
  storyboardId: string;
  expectedDraftHash: string;
  approve: true;
};
export function StoryboardApproval({
  owner,
  input,
  enabled,
  approved,
}: {
  owner: Owner;
  input: ApprovalInput;
  enabled: boolean;
  approved: boolean;
}) {
  const router = useRouter();
  const command = useVersionCommand<ApprovalInput, { subjectId: string }>(
    owner,
    "storyboard-approvals",
    (data, body): data is { subjectId: string } =>
      isRecord(data) &&
      typeof data.id === "string" &&
      /^apr_[0-9a-f]{32}$/.test(data.id) &&
      data.projectId === owner.projectId &&
      data.approvedBy === owner.ownerId &&
      data.subjectId === body.storyboardId &&
      data.contentHash === body.expectedContentHash &&
      data.kind === "story" &&
      data.reason === "explicit",
  );
  const [confirming, setConfirming] = useState<ApprovalInput | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [recoveredSubject, setRecoveredSubject] = useState<string | null>(null);
  const contextMatches =
    confirming && JSON.stringify(confirming) === JSON.stringify(input);
  async function approve() {
    if (!command.command && (!enabled || !contextMatches)) return;
    const response = await command.run(confirming ?? undefined);
    if (response?.subjectId === input.storyboardId) {
      setConfirmed(true);
      router.refresh();
    } else if (response && /^stb_[0-9a-f]{32}$/.test(response.subjectId)) {
      setRecoveredSubject(response.subjectId);
      setConfirming(null);
    }
  }
  return (
    <section
      className={
        enabled && !approved && !confirmed
          ? "studio-card storyboard-fields version-panel storyboard-next-action"
          : "studio-card storyboard-fields version-panel"
      }
      aria-label="Storyboard approval"
    >
      <h2>{approved || confirmed ? "Approval" : "Review and approve"}</h2>
      {enabled && !approved && !confirmed && !confirming && (
        <p>
          Check the narration and on-screen visuals before approving this
          version for video generation.
        </p>
      )}
      {command.command &&
        command.command.body.storyboardId !== input.storyboardId && (
          <p>The pending approval request is for a different version.</p>
        )}
      {recoveredSubject && (
        <p role="status">
          Recovered approval for{" "}
          <a href={`/storyboards/${recoveredSubject}`}>the other version</a>.
        </p>
      )}
      {(approved || confirmed) && (
        <p role="status">This version is approved.</p>
      )}
      {confirming && !command.command && !confirmed && (
        <p>Approve the exact storyboard version shown on this page?</p>
      )}
      <div className="project-actions">
        {command.command ? (
          <button
            className="navigation-link"
            type="button"
            onClick={approve}
            disabled={command.busy}
          >
            Check approval request
          </button>
        ) : (
          !approved &&
          !confirmed &&
          (confirming ? (
            <>
              <button
                className="navigation-link primary-action"
                type="button"
                onClick={approve}
                disabled={!contextMatches || !enabled || command.busy}
              >
                Confirm approval
              </button>
              <button
                className="navigation-link"
                type="button"
                onClick={() => setConfirming(null)}
              >
                Cancel
              </button>
            </>
          ) : (
            <button
              className="navigation-link primary-action"
              type="button"
              onClick={() => setConfirming(input)}
              disabled={!command.ready || !enabled}
            >
              Approve storyboard
            </button>
          ))
        )}
      </div>
      {!enabled && !approved && !confirmed && (
        <p>
          Review a current storyboard or save your edits as a version first.
        </p>
      )}
      {command.error && <p role="alert">{command.error}</p>}
    </section>
  );
}
