"use client";

import { type FormEvent, useEffect, useState } from "react";
import { jsonCommand, projectApi, ProjectRequestError } from "./project-api";

type Idea = { topic: string; angle: string };
type Receipt = {
  id: string;
  state: "running" | "completed" | "failed" | "unknown";
  sourceDraftRevision: number;
  suggestions: Idea[];
  errorCode: string | null;
};
type Command = {
  key: string;
  input: { expectedDraftRevision: number; prompt: string };
};
const terminalRejection = new Set([
  "VALIDATION_FAILED",
  "NOT_FOUND",
  "REVISION_CONFLICT",
  "IDEMPOTENCY_KEY_REUSED",
]);
const preAdmissionRejection = new Set([
  "PROVIDER_CONFIGURATION",
  "PROJECT_BUSY",
  "RATE_LIMITED",
]);
const failureCopy: Record<string, string> = {
  PROVIDER_AUTHORIZATION:
    "The planning provider denied access. Ask your studio operator to check the provider account.",
  PROVIDER_CONFIGURATION: "The planning provider could not use the configured model.",
  PROVIDER_LIMIT: "The planning provider reached its usage limit. Try again later.",
  PROVIDER_RESPONSE_INVALID:
    "The planning provider returned incomplete or invalid suggestions.",
  PROVIDER_OUTCOME_UNKNOWN:
    "The result could not be confirmed. You can start a new request.",
};

export function IdeaSuggestions({
  projectId,
  ownerId,
  revision,
  settled,
  onUseIdea,
}: {
  projectId: string;
  ownerId: string;
  revision: number;
  settled: boolean;
  onUseIdea: (topic: string) => void;
}) {
  const [prompt, setPrompt] = useState("");
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [pending, setPending] = useState(false);
  const [ready, setReady] = useState(false);
  const [retry, setRetry] = useState<Command | null>(null);
  const [storageReady, setStorageReady] = useState(false);
  const [acceptedId, setAcceptedId] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [error, setError] = useState("");
  const [readError, setReadError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const url = `/api/projects/${projectId}/idea-suggestions`;
  const storageKey = `videxplain:idea-command:v1:${ownerId}:${projectId}`;
  const running = receipt?.state === "running";
  const current = settled && receipt?.sourceDraftRevision === revision;

  useEffect(() => {
    try {
      const stored = window.sessionStorage.getItem(storageKey);
      if (stored) {
        const command = JSON.parse(stored) as Command;
        if (
          typeof command?.key !== "string" ||
          typeof command.input?.prompt !== "string" ||
          !Number.isInteger(command.input.expectedDraftRevision)
        )
          throw new Error("Invalid saved idea request.");
        setRetry(command);
        setPrompt(command.input.prompt);
      }
      setStorageReady(true);
    } catch {
      setError("Could not load idea request recovery in this tab.");
    }
  }, [storageKey]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: Check again refreshes the latest receipt.
  useEffect(() => {
    if (!storageReady || pending || (retry && !acceptedId)) return;
    const controller = new AbortController();
    let timer: number;
    async function read() {
      try {
        const result = await projectApi<{ data: Receipt | null }>(url, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (acceptedId && result.data?.id !== acceptedId) {
          setAcceptedId(null);
          setError("Retry the same request to check its result.");
          return;
        }
        if (acceptedId && result.data?.state !== "running") {
          window.sessionStorage.removeItem(storageKey);
          setAcceptedId(null);
          setRetry(null);
        }
        setReceipt(result.data);
        setReady(true);
        setReadError(false);
        if (result.data?.state === "running")
          timer = window.setTimeout(read, 2_500);
      } catch {
        if (!controller.signal.aborted) setReadError(true);
      }
    }
    void read();
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [acceptedId, pending, refresh, retry, storageKey, storageReady, url]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      pending ||
      !storageReady ||
      (!retry && (!ready || !settled || running || !prompt.trim()))
    )
      return;
    const command = retry ?? {
      key: crypto.randomUUID(),
      input: { expectedDraftRevision: revision, prompt },
    };
    if (!retry) {
      try {
        window.sessionStorage.setItem(storageKey, JSON.stringify(command));
      } catch {
        setError("Could not save this request for retry in this tab.");
        return;
      }
      setRetry(command);
    }
    setPending(true);
    setError("");
    setNeedsSignIn(false);
    try {
      const { data } = await projectApi<{ data: Receipt }>(
        url,
        jsonCommand("POST", command.input, command.key, ownerId),
        65_000,
      );
      if (
        typeof data?.id !== "string" ||
        !/^igs_[A-Za-z0-9_-]{16,64}$/.test(data.id) ||
        data.sourceDraftRevision !== command.input.expectedDraftRevision ||
        !["running", "completed", "failed", "unknown"].includes(data.state) ||
        !Array.isArray(data.suggestions)
      )
        throw new Error("Invalid idea receipt.");
      if (data.state === "running") {
        setAcceptedId(data.id);
      } else {
        window.sessionStorage.removeItem(storageKey);
        setAcceptedId(null);
        setRetry(null);
      }
      setReceipt(data);
    } catch (error) {
      if (
        error instanceof ProjectRequestError &&
        error.code &&
        (terminalRejection.has(error.code) ||
          (!retry && preAdmissionRejection.has(error.code)))
      ) {
        try {
          window.sessionStorage.removeItem(storageKey);
          setAcceptedId(null);
          setRetry(null);
        } catch {
          setError("Could not update request recovery in this tab.");
          return;
        }
        setError(error.message);
      } else {
        setAcceptedId(null);
        setNeedsSignIn(
          error instanceof ProjectRequestError && error.status === 401,
        );
        setError(
          error instanceof ProjectRequestError
            ? error.message
            : "Could not confirm the request. Retry to check its result.",
        );
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <section
      className="idea-panel studio-card"
      aria-labelledby="brainstorm-heading"
    >
      <h2 id="brainstorm-heading">Brainstorm ideas</h2>
      <form className="session-form idea-fields" onSubmit={submit}>
        <label>
          What would you like to explain?
          <textarea
            rows={3}
            value={prompt}
            maxLength={2_000}
            onChange={(event) => setPrompt(event.target.value)}
            disabled={pending || Boolean(retry)}
          />
        </label>
        <button
          className="navigation-link"
          type="submit"
          disabled={
            pending ||
            !storageReady ||
            (!retry && (!ready || !settled || running || !prompt.trim()))
          }
        >
          {retry ? "Retry same request" : "Get ideas"}
        </button>
      </form>
      {(pending || running) && <p role="status">Getting ideas…</p>}
      {error && <p role="alert">{error}</p>}
      {needsSignIn && (
        <a className="navigation-link" href="/sign-in">
          Sign in to retry
        </a>
      )}
      {readError && (
        <>
          <p role="alert">Could not check saved suggestions.</p>
          <button
            className="navigation-link"
            type="button"
            onClick={() => setRefresh(refresh + 1)}
          >
            Check again
          </button>
        </>
      )}
      {receipt?.errorCode && !pending && (
        <p role="status">
          {failureCopy[receipt.errorCode] ??
            "Idea suggestions are temporarily unavailable."}
        </p>
      )}
      {receipt?.state === "completed" && (
        <>
          {receipt.sourceDraftRevision !== revision && (
            <p>These ideas are from an earlier draft.</p>
          )}
          <ul className="idea-suggestions">
            {receipt.suggestions.map(({ topic, angle }) => (
              <li key={topic}>
                <h3>{topic}</h3>
                <p>{angle}</p>
                <button
                  className="navigation-link"
                  type="button"
                  disabled={!current || pending || Boolean(retry)}
                  onClick={() => onUseIdea(topic)}
                >
                  Use idea
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
