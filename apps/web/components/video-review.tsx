"use client";

import { useCallback, useEffect, useState } from "react";
import { jobIdPattern, type JobView } from "@/src/jobs/contracts";
import type { CaptionOverride } from "@/src/render/captions";
import {
  captionRequestTimeoutMs,
  type ReviewInput,
  type Selection,
  type VideoApproval,
  type VideoPage,
  type VideoView,
  videoIdPattern,
} from "@/src/videos/contracts";
import { CaptionEditor } from "./caption-editor";
import { GenerationPanel } from "./generation-panel";
import { InstagramPublishing } from "./instagram-publishing";
import { jsonCommand, projectApi, ProjectRequestError } from "./project-api";

type RevisionInput =
  | {
      action: "captions";
      expectedRenderSpecHash: string;
      overrides: CaptionOverride[];
    }
  | { action: "regenerate"; expectedRenderSpecHash: string };
type Command = (ReviewInput | RevisionInput) & { key: string; videoId: string };
type RevisionResult = {
  sourceVideoId: string;
  sourceRenderSpecHash: string;
  job: JobView;
};
const recoveryLabel = {
  approve: "Check approval request",
  select: "Check selection request",
  captions: "Check caption revision request",
  regenerate: "Check render request",
};
type Grant = { url: string; expiresAt: string };
type MediaAction = "preview" | "video" | "captions";
const actions: Record<MediaAction, string> = {
  preview: "Load preview",
  video: "Prepare MP4 download",
  captions: "Prepare captions download",
};

function pendingCommands(prefix: string) {
  const values: Command[] = [];
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index);
    if (!key?.startsWith(prefix)) continue;
    try {
      const command = JSON.parse(localStorage.getItem(key) ?? "null");
      if (
        command?.key &&
        key === prefix + command.key &&
        videoIdPattern.test(command.videoId) &&
        Object.hasOwn(recoveryLabel, command.action)
      )
        values.push(command);
    } catch {
      // Ignore malformed browser storage.
    }
  }
  return values;
}

function Player({
  video,
  ownerId,
  onApprove,
  busy,
}: {
  video: VideoView;
  ownerId: string;
  onApprove: () => void;
  busy: boolean;
}) {
  const [grants, setGrants] = useState<Partial<Record<MediaAction, Grant>>>({});
  const [waiting, setWaiting] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [error, setError] = useState("");
  const preview = grants.preview;
  useEffect(() => {
    const dates = Object.values(grants).map((grant) =>
      Date.parse(grant.expiresAt),
    );
    if (!dates.length) return;
    const timeout = setTimeout(
      () => {
        const now = Date.now();
        setGrants((previous) =>
          Object.fromEntries(
            Object.entries(previous).filter(
              ([, grant]) => Date.parse(grant.expiresAt) > now,
            ),
          ),
        );
        if (preview && Date.parse(preview.expiresAt) <= now) {
          setLoaded(false);
          setReviewed(false);
        }
        setError("A media link expired. Prepare a new link to continue.");
      },
      Math.max(0, Math.min(...dates) - Date.now()),
    );
    return () => clearTimeout(timeout);
  }, [grants, preview]);

  async function requestMedia(action: MediaAction) {
    setWaiting(true);
    setError("");
    try {
      const assetId =
        action === "captions" ? video.captionsAssetId : video.outputAssetId;
      const { data } = await projectApi<{ data: Grant }>(
        `/api/assets/${assetId}/access`,
        jsonCommand(
          "POST",
          { purpose: action === "preview" ? "preview" : "download" },
          undefined,
          ownerId,
        ),
      );
      if (!Number.isFinite(Date.parse(data.expiresAt))) throw new Error();
      if (action === "preview") {
        setLoaded(false);
        setReviewed(false);
      }
      setGrants((previous) => ({ ...previous, [action]: data }));
    } catch (failure) {
      setError(
        failure instanceof ProjectRequestError
          ? failure.message
          : "The private media link could not be prepared.",
      );
    } finally {
      setWaiting(false);
    }
  }
  return (
    <section
      aria-label="Video playback"
      className="studio-card video-review-player"
    >
      <div className="video-review-stage">
        {preview ? (
          // biome-ignore lint/a11y/useMediaCaption: The rendered MP4 includes timed on-screen captions and a separate VTT download.
          <video
            key={preview.url}
            controls
            playsInline
            crossOrigin="anonymous"
            preload="metadata"
            src={preview.url}
            onLoadedMetadata={() => setLoaded(true)}
            onError={() => {
              setGrants(({ preview: _expired, ...others }) => others);
              setLoaded(false);
              setReviewed(false);
              setError(
                "The preview could not be opened. Prepare a new link to retry.",
              );
            }}
          />
        ) : (
          <button
            type="button"
            className="button button-primary"
            disabled={waiting}
            onClick={() => void requestMedia("preview")}
          >
            {actions.preview}
          </button>
        )}
      </div>
      <div className="workspace-actions">
        {preview && (
          <button
            type="button"
            className="button button-secondary"
            disabled={waiting}
            onClick={() => void requestMedia("preview")}
          >
            Refresh preview link
          </button>
        )}
        {(["video", "captions"] as const).map((action) =>
          grants[action] ? (
            <a
              key={action}
              className="button button-secondary"
              href={grants[action].url}
              referrerPolicy="no-referrer"
              rel="noreferrer"
            >
              {action === "video" ? "Download MP4" : "Download captions"}
            </a>
          ) : (
            <button
              key={action}
              type="button"
              className="button button-secondary"
              disabled={waiting}
              onClick={() => void requestMedia(action)}
            >
              {actions[action]}
            </button>
          ),
        )}
      </div>
      {error && <p role="status">{error}</p>}
      {video.approval ? (
        <p role="status">This video version is approved.</p>
      ) : (
        <section className="version-panel" aria-label="Final video approval">
          <label>
            <input
              type="checkbox"
              disabled={!loaded || busy}
              checked={reviewed}
              onChange={(event) => setReviewed(event.target.checked)}
            />{" "}
            I watched and reviewed this exact video version.
          </label>
          <button
            className="button button-primary"
            type="button"
            disabled={!loaded || !reviewed || busy}
            onClick={onApprove}
          >
            Approve video
          </button>
        </section>
      )}
    </section>
  );
}

export function VideoReview({
  initial,
  current,
  ownerId,
  revisionEnabled,
  publishingEnabled = false,
  instagramSettingsUrl,
  focusedPublication,
}: {
  initial: VideoPage;
  current: VideoView | null;
  ownerId: string;
  revisionEnabled?: boolean;
  publishingEnabled?: boolean;
  instagramSettingsUrl?: string;
  focusedPublication?: string;
}) {
  const [page, setPage] = useState(initial);
  const [video, setVideo] = useState(current);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState<Command[]>([]);
  const [generation, setGeneration] = useState("");
  const prefix = `videxplain:video-review:v1:${ownerId}:${initial.project.id}:`;
  const refreshPending = useCallback(() => {
    try {
      setPending(pendingCommands(prefix));
    } catch {}
  }, [prefix]);

  useEffect(() => {
    refreshPending();
    window.addEventListener("storage", refreshPending);
    return () => window.removeEventListener("storage", refreshPending);
  }, [refreshPending]);

  async function readVersion(id: string) {
    return (await projectApi<{ data: VideoView }>(`/api/videos/${id}`)).data;
  }
  async function refresh(cursor?: string) {
    const next = await projectApi<VideoPage>(
      `/api/projects/${initial.project.id}/videos${cursor ? `?cursor=${cursor}` : ""}`,
    );
    if (cursor) {
      setPage((previous) => ({
        ...next,
        data: [
          ...new Map(
            [...previous.data, ...next.data].map((row) => [row.id, row]),
          ).values(),
        ],
      }));
      return;
    }
    setPage(next);
    const seen = video
      ? (next.data.find((row) => row.id === video.id) ??
        (await readVersion(video.id)))
      : next.data[0];
    setVideo(seen ?? null);
  }
  async function load(cursor?: string) {
    setBusy(true);
    setNotice("");
    try {
      await refresh(cursor);
    } catch {
      setNotice("Video versions could not be refreshed.");
    } finally {
      setBusy(false);
    }
  }

  async function send(command: Command) {
    setBusy(true);
    setNotice("");
    const { action, key, videoId, ...body } = command;
    const storageKey = prefix + key;
    try {
      localStorage.setItem(storageKey, JSON.stringify(command));
    } catch {
      setNotice("Could not save this command for recovery.");
      setBusy(false);
      return;
    }
    refreshPending();
    try {
      const { data } = await projectApi<{
        data: VideoApproval | Selection | RevisionResult;
      }>(
        `/api/videos/${videoId}/${action}`,
        jsonCommand(
          action === "captions" ? "PATCH" : "POST",
          body,
          key,
          ownerId,
        ),
        action === "captions" || action === "regenerate"
          ? captionRequestTimeoutMs
          : undefined,
      );
      if (command.action === "captions" || command.action === "regenerate") {
        if (
          !("job" in data) ||
          data.sourceVideoId !== videoId ||
          data.sourceRenderSpecHash !== command.expectedRenderSpecHash ||
          data.job.projectId !== initial.project.id ||
          !jobIdPattern.test(data.job.id)
        )
          throw new Error("Revision response did not match the command.");
        localStorage.removeItem(storageKey);
        refreshPending();
        setGeneration(data.job.id);
        setNotice("A new video version was queued.");
        return;
      }
      if (
        !("projectId" in data) ||
        data.projectId !== initial.project.id ||
        (action === "approve"
          ? !("subjectId" in data) || data.subjectId !== videoId
          : !("videoId" in data) || data.videoId !== videoId)
      )
        throw new Error("Review response did not match the command.");
      localStorage.removeItem(storageKey);
      refreshPending();
      if ("subjectId" in data)
        setVideo((previous) =>
          previous?.id === videoId ? { ...previous, approval: data } : previous,
        );
      if ("videoId" in data)
        setPage((previous) => ({
          ...previous,
          project: {
            ...previous.project,
            revision: data.projectRevision,
            selectedVideoId: data.videoId,
          },
        }));
      setNotice(
        action === "approve"
          ? "Video approval saved."
          : "Selected video saved.",
      );
      await refresh().catch(() => {});
    } catch (failure) {
      if (
        failure instanceof ProjectRequestError &&
        [400, 404, 409, 422].includes(failure.status)
      ) {
        try {
          localStorage.removeItem(storageKey);
        } catch {}
        refreshPending();
        setNotice(failure.message);
        await refresh().catch(() => {});
      } else {
        setNotice(
          failure instanceof ProjectRequestError && failure.status === 503
            ? `${failure.message} The request is saved for recovery.`
            : "Could not confirm the command. Check the saved request to recover its result.",
        );
      }
    } finally {
      setBusy(false);
    }
  }

  function submit(input: ReviewInput | RevisionInput) {
    if (video)
      void send({ ...input, videoId: video.id, key: crypto.randomUUID() });
  }
  const choices =
    video && !page.data.some((row) => row.id === video.id)
      ? [video, ...page.data]
      : page.data;
  return (
    <>
      <div className="workspace-actions">
        <button
          className="button button-secondary"
          type="button"
          disabled={busy}
          onClick={() => void load()}
        >
          Refresh versions
        </button>
      </div>
      {notice && <p role="status">{notice}</p>}
      {pending.map((command) => (
        <button
          key={command.key}
          className="button button-secondary"
          type="button"
          disabled={busy}
          onClick={() => void send(command)}
        >
          {recoveryLabel[command.action]}
        </button>
      ))}
      {video ? (
        <div className="video-review-layout">
          <Player
            key={video.id}
            video={video}
            ownerId={ownerId}
            busy={busy}
            onApprove={() =>
              submit({
                action: "approve",
                expectedOutputHash: video.outputHash,
                expectedRenderSpecHash: video.renderSpecHash,
                approve: true,
              })
            }
          />
          <section className="studio-card version-panel">
            <h2>Video versions</h2>
            <ul className="video-version-list">
              {choices.map((row) => (
                <li key={row.id}>
                  <button
                    type="button"
                    className="button button-secondary"
                    aria-pressed={video.id === row.id}
                    disabled={busy}
                    onClick={() => setVideo(row)}
                  >
                    {row.title} · {Math.round(row.durationSeconds)} s
                    {page.project.selectedVideoId === row.id && " · Selected"}
                    {row.approval && " · Approved"}
                    {row.parentVideoId && " · Revision"}
                    <time
                      className="video-version-time"
                      dateTime={row.createdAt}
                    >
                      {row.createdAt.slice(0, 16).replace("T", " ")} UTC
                    </time>
                  </button>
                </li>
              ))}
            </ul>
            {page.page.nextCursor && (
              <button
                type="button"
                className="button button-secondary"
                disabled={busy}
                onClick={() => void load(page.page.nextCursor ?? undefined)}
              >
                Load older versions
              </button>
            )}
            {page.project.selectedVideoId !== video.id && (
              <button
                type="button"
                className="button button-primary"
                disabled={busy}
                onClick={() =>
                  submit({
                    action: "select",
                    expectedProjectRevision: page.project.revision,
                  })
                }
              >
                Select this version
              </button>
            )}
          </section>
        </div>
      ) : (
        <section className="studio-card storyboard-next-action">
          <h2>No video yet</h2>
          <p>
            Finished videos will appear here. Open your storyboard to review it
            and check generation progress.
          </p>
          <a
            className="navigation-link primary-action"
            href={`/projects/${initial.project.id}/storyboard`}
          >
            Go to Storyboard
          </a>
        </section>
      )}
      {video && (
        <InstagramPublishing
          key={video.id}
          video={video}
          ownerId={ownerId}
          enabled={publishingEnabled}
          settingsUrl={instagramSettingsUrl}
          focusedPublication={focusedPublication}
        />
      )}
      {revisionEnabled && video && (
        <CaptionEditor
          key={video.id}
          video={video}
          ownerId={ownerId}
          busy={busy}
          onSave={(overrides) =>
            submit({
              action: "captions",
              expectedRenderSpecHash: video.renderSpecHash,
              overrides,
            })
          }
          onRegenerate={() =>
            submit({
              action: "regenerate",
              expectedRenderSpecHash: video.renderSpecHash,
            })
          }
        />
      )}
      {(revisionEnabled || generation) && (
        <GenerationPanel
          key={generation}
          jobId={generation || undefined}
          owner={{ ownerId, projectId: initial.project.id }}
          input={null}
          renderingEnabled
          statusOnly
        />
      )}
    </>
  );
}
