"use client";

import { useCallback, useEffect, useState } from "react";
import {
  activeStates,
  type GenerationInput,
  type JobView,
  jobIdPattern,
} from "@/src/jobs/contracts";
import { videoIdForJob } from "@/src/videos/contracts";
import { projectApi } from "./project-api";
import {
  useVersionCommand,
  versionCommandStorageKey,
} from "./storyboard-version-actions";

type Owner = { ownerId: string; projectId: string };
const status: Record<JobView["state"], string> = {
  queued: "Queued",
  running: "Checking the approved storyboard",
  cancel_requested: "Cancellation requested",
  cancelled: "Cancelled",
  needs_input: "Preparation complete",
  failed: "Preparation failed",
  succeeded: "Video ready",
};
const message: Record<NonNullable<JobView["errorCode"]>, string> = {
  RENDERER_NOT_CONNECTED:
    "The storyboard passed preflight. Video rendering is not connected yet.",
  INPUT_INVALID: "The saved generation input did not pass validation.",
  QUEUE_EXPIRED: "The job expired before the worker started it.",
  JOB_DEADLINE: "The job reached its deadline.",
  ACCESS_REVOKED: "Studio access changed while the job was running.",
  PROVIDER_OUTCOME_UNKNOWN:
    "The speech request could not be confirmed. A new generation may use speech credits again.",
  SPEECH_RECOVERY_REQUIRED:
    "The previous speech file could not be recovered. A new generation may use speech credits again.",
  SPEECH_TIMING_INVALID:
    "The measured narration or animation cues fell outside the video timing limits.",
  RENDER_FAILED: "The local renderer could not produce a valid video.",
  STORAGE_UNAVAILABLE:
    "The finished files could not be verified in private storage.",
};
const renderSteps = [
  ["queued", "Queued"],
  ["checking", "Checking storyboard"],
  ["speech", "Preparing narration"],
  ["rendering", "Rendering video"],
  ["uploading", "Verifying files"],
  ["complete", "Ready"],
] as const;

function isJob(data: unknown): data is JobView {
  return (
    !!data &&
    typeof data === "object" &&
    "id" in data &&
    typeof data.id === "string" &&
    jobIdPattern.test(data.id) &&
    "state" in data &&
    typeof data.state === "string" &&
    Object.hasOwn(status, data.state)
  );
}

function Cancel({
  owner,
  jobId,
  job,
  syncRecovery,
  onChange,
}: {
  owner: Owner;
  jobId: string;
  job: JobView | null;
  syncRecovery: () => void;
  onChange: (result: JobView | undefined) => void;
}) {
  const cancel = useVersionCommand(
    owner,
    `cancel-${jobId}`,
    (data): data is JobView =>
      isJob(data) &&
      data.id === jobId &&
      data.projectId === owner.projectId &&
      (data.state === "cancelled" || data.state === "cancel_requested"),
    `/api/jobs/${jobId}/cancel`,
  );
  async function submit() {
    const request = cancel.run(
      job ? { expectedRevision: job.revision } : undefined,
    );
    syncRecovery();
    const result = await request;
    syncRecovery();
    onChange(result);
  }
  return (
    <>
      {(job?.actions.cancel || cancel.command) && (
        <button
          type="button"
          className="button button-secondary"
          disabled={!cancel.ready || cancel.busy}
          onClick={() => void submit()}
        >
          {cancel.command ? "Check cancellation request" : "Cancel job"}
        </button>
      )}
      {cancel.error && <p role="status">{cancel.error}</p>}
    </>
  );
}

export function GenerationPanel({
  owner,
  input,
  jobId,
  renderingEnabled = false,
  statusOnly = false,
  storyboardTitle,
}: {
  owner: Owner;
  input: GenerationInput | null;
  jobId?: string;
  renderingEnabled?: boolean;
  statusOnly?: boolean;
  storyboardTitle?: string;
}) {
  const [job, setJob] = useState<JobView | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [readError, setReadError] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [recoverableJobs, setRecoverableJobs] = useState<string[]>([]);
  const [confirmedCancellation, setConfirmedCancellation] = useState<JobView>();
  const update = () => setRefresh((value) => value + 1);
  const cancellationPrefix = versionCommandStorageKey(owner, "cancel-");
  const syncCancellationRecovery = useCallback(() => {
    try {
      const pending: string[] = [];
      for (let index = 0; index < sessionStorage.length; index++) {
        const key = sessionStorage.key(index);
        if (!key?.startsWith(cancellationPrefix)) continue;
        const id = key.slice(cancellationPrefix.length);
        if (jobIdPattern.test(id)) pending.push(id);
      }
      setRecoverableJobs(pending);
    } catch {
      // The command hook reports storage errors when a cancellation is attempted.
    }
  }, [cancellationPrefix]);
  useEffect(() => syncCancellationRecovery(), [syncCancellationRecovery]);
  const command = useVersionCommand<GenerationInput, JobView>(
    owner,
    "generations",
    (data, body): data is JobView =>
      isJob(data) && data.storyboardId === body.storyboardId,
  );
  const statusUrl = jobId
    ? `/api/jobs/${jobId}`
    : `/api/projects/${owner.projectId}/generations`;

  // biome-ignore lint/correctness/useExhaustiveDependencies: A completed command restarts polling immediately.
  useEffect(() => {
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let reading = false;
    async function read() {
      if (
        stop.signal.aborted ||
        document.visibilityState !== "visible" ||
        reading
      )
        return;
      reading = true;
      let nextDelay: number | undefined;
      try {
        const { data } = await projectApi<{ data: JobView | null }>(statusUrl, {
          signal: stop.signal,
        });
        if (stop.signal.aborted) return;
        setJob(data);
        setReadError(false);
        setLoaded(true);
        if (data && activeStates.some((state) => state === data.state))
          nextDelay = 4_000;
      } catch {
        if (!stop.signal.aborted) {
          setReadError(true);
          nextDelay = 15_000;
        }
      } finally {
        reading = false;
        if (
          !stop.signal.aborted &&
          document.visibilityState === "visible" &&
          nextDelay !== undefined
        )
          timer = setTimeout(() => void read(), nextDelay);
      }
    }
    function wake() {
      clearTimeout(timer);
      void read();
    }
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    void read();
    return () => {
      stop.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
    };
  }, [statusUrl, refresh]);

  async function submit() {
    setConfirming(false);
    await command.run(
      input
        ? {
            ...input,
            ...(renderingEnabled &&
              acknowledged && { acknowledgePossibleRepeat: true }),
          }
        : undefined,
    );
    setAcknowledged(false);
    update();
  }
  const active = activeStates.some((state) => state === job?.state);
  const sameVersion = Boolean(
    input && job?.storyboardId === input.storyboardId,
  );
  const outputReady = sameVersion && Boolean(job?.output);
  const prepared = sameVersion && job?.errorCode === "RENDERER_NOT_CONNECTED";
  const cancellationJobs = new Set(recoverableJobs);
  if (job) cancellationJobs.add(job.id);
  if (
    !statusOnly &&
    !input &&
    !job &&
    !readError &&
    !command.command &&
    cancellationJobs.size === 0 &&
    !confirmedCancellation
  )
    return null;
  return (
    <section
      className={
        input
          ? "studio-card version-panel storyboard-next-action"
          : "studio-card version-panel"
      }
    >
      <h2>{statusOnly ? "Generation timeline" : "Video generation"}</h2>
      {input && !loaded && !readError && (
        <p role="status">Checking generation status…</p>
      )}
      {input && loaded && !sameVersion && !confirming && !command.command && (
        <p>
          {renderingEnabled
            ? "Generate a narrated video from this approved storyboard."
            : "Check this approved version for rendering. This environment can run the check only."}
        </p>
      )}
      {job && (
        <div>
          <p role="status">
            <strong>
              {job.errorCode &&
              job.errorCode !== "RENDERER_NOT_CONNECTED" &&
              (job.state === "needs_input" || job.state === "failed")
                ? "Generation stopped"
                : job.state === "running" && renderingEnabled
                  ? (renderSteps.find(([stage]) => stage === job.stage)?.[1] ??
                    status.running)
                  : status[job.state]}
            </strong>
            {job.errorCode && ` · ${message[job.errorCode]}`}
          </p>
          {renderingEnabled && (active || job.state === "succeeded") && (
            <ul className="generation-timeline" aria-label="Generation stages">
              {renderSteps.map(([stage, label]) => (
                <li
                  key={stage}
                  aria-current={job.stage === stage ? "step" : undefined}
                >
                  {label}
                </li>
              ))}
            </ul>
          )}
          {job.output && (
            <p>
              {Math.round(job.output.durationSeconds)} seconds ·{" "}
              <a
                className={outputReady ? "button button-primary" : undefined}
                href={`/projects/${owner.projectId}/video?version=${videoIdForJob(job.id)}`}
              >
                Review video
              </a>
            </p>
          )}
          {job.storyboardId !== input?.storyboardId && (
            <p>
              <a href={`/storyboards/${job.storyboardId}`}>
                View the job’s storyboard
              </a>
            </p>
          )}
        </div>
      )}
      {Array.from(cancellationJobs, (id) => (
        <Cancel
          key={id}
          owner={owner}
          jobId={id}
          job={job?.id === id ? job : null}
          syncRecovery={syncCancellationRecovery}
          onChange={(result) => {
            if (result) setConfirmedCancellation(result);
            update();
          }}
        />
      ))}
      {confirmedCancellation && confirmedCancellation.id !== job?.id && (
        <p role="status">Cancellation confirmed for an earlier job.</p>
      )}
      {readError && (
        <p role="status">Generation status could not be loaded. Retrying.</p>
      )}
      {!statusOnly && command.error && <p role="status">{command.error}</p>}
      {statusOnly ? null : command.command ? (
        <button
          className="button button-secondary"
          type="button"
          disabled={command.busy}
          onClick={() => void submit()}
        >
          Check generation request
        </button>
      ) : confirming ? (
        <section
          className="generation-confirmation"
          aria-label="Confirm generation preparation"
        >
          <h3>
            {renderingEnabled
              ? "Confirm video generation"
              : "Confirm preparation check"}
          </h3>
          {storyboardTitle && <p>Approved version · {storyboardTitle}</p>}
          {renderingEnabled ? (
            <>
              <p>
                This job generates narration, renders the video, and adds the
                finished version to the Video tab.
              </p>
              <label>
                <input
                  type="checkbox"
                  checked={acknowledged}
                  onChange={(event) => setAcknowledged(event.target.checked)}
                />{" "}
                I understand this may use speech credits again.
              </label>
            </>
          ) : (
            <p>
              The worker checks the storyboard and its approval. When the check
              completes, its result appears here. Rendering requires a connected
              renderer.
            </p>
          )}
          <div className="workspace-actions">
            <button
              className="button button-primary"
              type="button"
              disabled={command.busy || (renderingEnabled && !acknowledged)}
              onClick={() => void submit()}
            >
              {renderingEnabled ? "Confirm generation" : "Confirm preparation"}
            </button>
            <button
              className="button button-secondary"
              type="button"
              onClick={() => setConfirming(false)}
            >
              Cancel
            </button>
          </div>
        </section>
      ) : (
        input && (
          <button
            className={
              outputReady || prepared
                ? "button button-secondary"
                : "button button-primary"
            }
            type="button"
            disabled={
              !loaded || readError || !command.ready || command.busy || active
            }
            onClick={() => setConfirming(true)}
          >
            {renderingEnabled
              ? outputReady
                ? "Generate another video"
                : "Generate video"
              : prepared
                ? "Run preparation again"
                : "Prepare generation"}
          </button>
        )
      )}
    </section>
  );
}
