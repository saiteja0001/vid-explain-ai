"use client";

import { useEffect, useState } from "react";
import {
  captionKey,
  type CaptionGroup,
  type CaptionOverride,
  type CaptionReview,
} from "@/src/render/captions";
import {
  captionRequestTimeoutMs,
  type VideoView,
} from "@/src/videos/contracts";
import { projectApi, ProjectRequestError } from "./project-api";

export const captionDraftKey = (
  ownerId: string,
  projectId: string,
  videoId: string,
  sourceHash: string,
) =>
  `videxplain:caption-draft:v1:${ownerId}:${projectId}:${videoId}:${sourceHash}`;

export function CaptionEditor({
  video,
  ownerId,
  busy,
  onSave,
  onRegenerate,
}: {
  video: VideoView;
  ownerId: string;
  busy: boolean;
  onSave: (overrides: CaptionOverride[]) => void;
  onRegenerate: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [review, setReview] = useState<CaptionReview | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState<
    "captions" | "regenerate" | null
  >(null);
  const storageKey = captionDraftKey(
    ownerId,
    video.projectId,
    video.id,
    video.renderSpecHash,
  );

  useEffect(() => {
    if (!open) return;
    const stop = new AbortController();
    async function load() {
      setLoading(true);
      setReview(null);
      setError("");
      try {
        const { data } = await projectApi<{ data: CaptionReview }>(
          `/api/videos/${video.id}/captions`,
          { signal: stop.signal },
          captionRequestTimeoutMs,
        );
        if (stop.signal.aborted) return;
        if (
          data.sourceVideoId !== video.id ||
          data.renderSpecHash !== video.renderSpecHash
        )
          throw new Error("Video changed.");
        setReview(data);
        try {
          const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "{}");
          const restored = Object.fromEntries(
            data.groups.flatMap((group) => {
              const key = captionKey(group);
              const value = saved?.[key];
              return typeof value === "string" && value.length <= 200
                ? [[key, value]]
                : [];
            }),
          );
          setDraft(restored);
        } catch {}
      } catch (failure) {
        if (!stop.signal.aborted)
          setError(
            failure instanceof ProjectRequestError
              ? failure.message
              : "The saved captions could not be loaded.",
          );
      } finally {
        if (!stop.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => stop.abort();
  }, [open, storageKey, video.id, video.renderSpecHash]);

  function saveDraft(next: Record<string, string>) {
    setDraft(next);
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      setError("Caption edits are available until you leave this screen.");
    }
  }

  const textFor = (group: CaptionGroup) =>
    draft[captionKey(group)] ?? group.displayText;
  const changed = review?.groups.some(
    (group) => textFor(group) !== group.displayText,
  );
  function confirm() {
    if (confirmation === "regenerate") onRegenerate();
    else if (review)
      onSave(
        review.groups.flatMap((group) => {
          const displayText = textFor(group);
          return displayText === group.originalText
            ? []
            : [
                {
                  displayText,
                  sceneId: group.sceneId,
                  speechFingerprint: group.speechFingerprint,
                  sourceStart: group.sourceStart,
                  sourceEnd: group.sourceEnd,
                },
              ];
        }),
      );
    setConfirmation(null);
  }

  return (
    <section className="studio-card version-panel">
      <h2>Caption revisions</h2>
      <p>
        Adjust capitalization and spacing. For spoken changes,{" "}
        <a href={`/storyboards/${video.storyboardId}`}>revise the storyboard</a>
        .
      </p>
      <div className="workspace-actions">
        <button
          type="button"
          className="button button-secondary"
          disabled={busy}
          onClick={() => {
            setOpen(!open);
            setConfirmation(null);
          }}
        >
          {open ? "Close captions" : "Edit captions"}
        </button>
        <button
          type="button"
          className="button button-secondary"
          disabled={busy}
          onClick={() => setConfirmation("regenerate")}
        >
          Render again
        </button>
      </div>
      {open && loading && <p role="status">Loading verified captions…</p>}
      {open && error && <p role="status">{error}</p>}
      {open && review && !loading && (
        <>
          <ul className="caption-editor-list">
            {review.groups.map((group) => (
              <li key={captionKey(group)}>
                <label>
                  <span>
                    {group.sceneId} · {(group.start / review.fps).toFixed(1)}–
                    {(group.end / review.fps).toFixed(1)} s
                  </span>
                  <input
                    value={textFor(group)}
                    maxLength={200}
                    disabled={busy || Boolean(confirmation)}
                    onChange={(event) =>
                      saveDraft({
                        ...draft,
                        [captionKey(group)]: event.target.value,
                      })
                    }
                  />
                </label>
              </li>
            ))}
          </ul>
          <div className="workspace-actions">
            <button
              type="button"
              className="button button-secondary"
              disabled={busy || Boolean(confirmation)}
              onClick={() =>
                saveDraft(
                  Object.fromEntries(
                    review.groups.map((group) => [
                      captionKey(group),
                      group.originalText,
                    ]),
                  ),
                )
              }
            >
              Restore original captions
            </button>
            <button
              type="button"
              className="button button-primary"
              disabled={busy || !changed || Boolean(confirmation)}
              onClick={() => setConfirmation("captions")}
            >
              Save caption revision
            </button>
          </div>
        </>
      )}
      {confirmation && (
        <section
          className="version-panel"
          aria-label="Confirm a new video version"
        >
          <p>
            Render a new version with the saved narration. The new version will
            need its own approval.
          </p>
          <div className="workspace-actions">
            <button
              type="button"
              className="button button-primary"
              disabled={busy}
              onClick={confirm}
            >
              Confirm render
            </button>
            <button
              type="button"
              className="button button-secondary"
              disabled={busy}
              onClick={() => setConfirmation(null)}
            >
              Back
            </button>
          </div>
        </section>
      )}
    </section>
  );
}
