"use client";

import { useEffect, useState } from "react";
import { jsonCommand, projectApi, ProjectRequestError } from "./project-api";

type ApplyCommand = {
  key: string;
  action: "apply" | "restore";
  input: {
    storyboardId: string;
    expectedDraftRevision: number;
    expectedContentHash: string;
  };
};
type ApplyDraft = {
  projectId: string;
  revision: number;
  sourceStoryboardId: string | null;
};
const rejectedApply = new Set([
  "VALIDATION_FAILED",
  "NOT_FOUND",
  "REVISION_CONFLICT",
  "HASH_MISMATCH",
  "IDEMPOTENCY_KEY_REUSED",
  "VOICE_UNAVAILABLE",
]);

export function ApplyStoryboard({
  projectId,
  ownerId,
  storyboardId,
  contentHash,
  revision,
  hasWorkingCopy,
  restore = false,
  primary = true,
}: {
  projectId: string;
  ownerId: string;
  storyboardId: string;
  contentHash: string;
  revision: number;
  hasWorkingCopy: boolean;
  restore?: boolean;
  primary?: boolean;
}) {
  const [command, setCommand] = useState<ApplyCommand | null>(null);
  const [storageReady, setStorageReady] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState("");
  const url = `/api/projects/${projectId}/draft`;
  const action = restore ? "restore" : "apply";
  const storageScope = `${ownerId}:${projectId}`;

  useEffect(() => {
    try {
      for (const savedAction of ["apply", "restore"] as const) {
        const stored = sessionStorage.getItem(
          `videxplain:storyboard-${savedAction}:v1:${storageScope}`,
        );
        if (!stored) continue;
        const recovered = JSON.parse(stored) as Omit<ApplyCommand, "action"> & {
          action?: ApplyCommand["action"];
        };
        if (
          typeof recovered?.key !== "string" ||
          (recovered.action !== undefined &&
            recovered.action !== savedAction) ||
          !/^stb_[0-9a-f]{32}$/.test(recovered.input?.storyboardId) ||
          !Number.isInteger(recovered.input.expectedDraftRevision) ||
          !/^[0-9a-f]{64}$/.test(recovered.input.expectedContentHash)
        )
          throw new Error("Invalid saved apply command.");
        setCommand({ ...recovered, action: savedAction });
        break;
      }
      setStorageReady(true);
    } catch {
      setError("Could not load apply request recovery in this tab.");
    }
  }, [storageScope]);

  async function apply() {
    if (!storageReady || pending || stale) return;
    if ((hasWorkingCopy || restore) && !confirming && !command) {
      setConfirming(true);
      return;
    }
    const sent = command ?? {
      key: crypto.randomUUID(),
      action,
      input: {
        storyboardId,
        expectedDraftRevision: revision,
        expectedContentHash: contentHash,
      },
    };
    const storageKey = `videxplain:storyboard-${sent.action}:v1:${storageScope}`;
    if (!command) {
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(sent));
        setCommand(sent);
      } catch {
        setError("Could not save this apply request for retry in this tab.");
        return;
      }
    }
    setPending(true);
    setError("");
    setNeedsSignIn(false);
    let applied = false;
    try {
      const { data: receipt } = await projectApi<{ data: ApplyDraft }>(
        `${url}/${sent.action}`,
        jsonCommand("POST", sent.input, sent.key, ownerId),
      );
      if (
        receipt?.projectId !== projectId ||
        receipt.sourceStoryboardId !== sent.input.storyboardId ||
        receipt.revision !== sent.input.expectedDraftRevision + 1
      )
        throw new Error("Invalid apply receipt.");
      applied = true;
      const { data } = await projectApi<{ data: ApplyDraft }>(url);
      if (
        data?.projectId !== projectId ||
        !Number.isInteger(data.revision) ||
        data.revision < receipt.revision ||
        (data.sourceStoryboardId !== null &&
          typeof data.sourceStoryboardId !== "string")
      )
        throw new Error("Invalid working storyboard response.");
      sessionStorage.removeItem(storageKey);
      setCommand(null);
      if (data.sourceStoryboardId !== sent.input.storyboardId) {
        setStale(true);
        setError(
          "The working storyboard changed. Refresh before applying this candidate.",
        );
        return;
      }
      window.location.assign(`/projects/${projectId}/storyboard`);
    } catch (error) {
      if (
        !applied &&
        error instanceof ProjectRequestError &&
        error.code &&
        rejectedApply.has(error.code)
      ) {
        try {
          sessionStorage.removeItem(storageKey);
          setCommand(null);
        } catch {
          setError("Could not update apply request recovery in this tab.");
          return;
        }
        setError(error.message);
        setStale(error.status === 409);
      } else {
        setNeedsSignIn(
          error instanceof ProjectRequestError && error.status === 401,
        );
        setError(
          error instanceof ProjectRequestError && error.status === 401
            ? error.message
            : "Could not confirm the change. Check the same request to recover it.",
        );
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="apply-storyboard">
      {command && command.input.storyboardId !== storyboardId && (
        <p>
          Check the pending apply request for another candidate before replacing
          the working storyboard.
        </p>
      )}
      {confirming && !command && (
        <p>
          {restore
            ? "Restore this version into the working draft? It may need review against the current idea."
            : "Replace the working storyboard and its edits with this candidate?"}
        </p>
      )}
      <div className="project-actions">
        {stale ? (
          <button
            className="navigation-link"
            type="button"
            onClick={() => window.location.reload()}
          >
            Refresh candidate
          </button>
        ) : (
          <button
            className={
              primary ? "navigation-link primary-action" : "navigation-link"
            }
            type="button"
            disabled={!storageReady || pending}
            onClick={apply}
          >
            {pending
              ? "Applying…"
              : command
                ? command.action === "restore"
                  ? "Check restore request"
                  : "Check apply request"
                : confirming
                  ? restore
                    ? "Confirm restore"
                    : "Replace working storyboard"
                  : restore
                    ? "Restore this version"
                    : "Edit this storyboard"}
          </button>
        )}
        {confirming && !command && !stale && (
          <button
            className="navigation-link"
            type="button"
            disabled={pending}
            onClick={() => setConfirming(false)}
          >
            Cancel
          </button>
        )}
      </div>
      {needsSignIn && (
        <a className="navigation-link" href="/sign-in">
          Sign in to recover
        </a>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
