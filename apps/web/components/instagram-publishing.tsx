"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { readConnection } from "@/src/instagram/repository";
import {
  actionInput,
  captionLimit,
  createInput,
  intentId,
  type PublishAction,
  type PublishHistory,
  type PublishInput,
  type PublishIntentView,
  type PublishState,
  type ReplaceInput,
  replaceInput,
} from "@/src/publishing/contracts";
import { scheduleChoices } from "@/src/publishing/schedule";
import type { VideoView } from "@/src/videos/contracts";
import {
  jsonCommand,
  ProjectRequestError,
  projectApi,
} from "./project-api";

type Connection = Awaited<ReturnType<typeof readConnection>>;
type Pending =
  | { action: "create"; key: string; body: PublishInput }
  | { action: "replace"; id: string; key: string; body: ReplaceInput }
  | {
      action: PublishAction;
      key: string;
      id: string;
      body: { expectedRevision: number; confirm: true };
    };
const endpoint = "/api/publish-intents";
const labels: Record<PublishState, string> = {
  scheduled: "Scheduled",
  queued: "Queued",
  preparing: "Sending video to Instagram",
  processing: "Instagram is processing the Reel",
  submitting: "Publishing",
  published: "Published",
  paused_auth: "Reconnect Instagram",
  failed_safe: "Delivery failed",
  outcome_unknown: "Checking the publish result",
  needs_attention: "Needs attention",
  cancelled: "Cancelled",
};
const progressing = new Set<PublishState>([
  "scheduled",
  "queued",
  "preparing",
  "processing",
  "submitting",
  "outcome_unknown",
]);
const rejected = new Set([
  "DESTINATION_CHANGED",
  "VIDEO_NOT_APPROVED",
  "VIDEO_NOT_READY",
  "RECONNECT_REQUIRED",
  "ALREADY_PUBLISHED",
  "PUBLICATION_EXISTS",
  "REVISION_CONFLICT",
  "IDEMPOTENCY_KEY_REUSED",
  "VALIDATION_FAILED",
  "INTENT_NOT_RETRYABLE",
  "INTENT_ALREADY_CLAIMED",
  "PUBLISHING_DISABLED",
  "INVALID_LOCAL_TIME",
  "AMBIGUOUS_LOCAL_TIME",
  "INVALID_UTC_OFFSET",
  "INVALID_SCHEDULE",
  "RETRY_WINDOW_EXPIRED",
]);

function storedCommand(key: string, video: VideoView): Pending | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (
      !value ||
      typeof value.key !== "string" ||
      !/^[\w-]{16,128}$/.test(value.key)
    )
      return null;
    if (value.action === "create") {
      const parsed = createInput.safeParse(value.body);
      if (
        !parsed.success ||
        parsed.data.projectId !== video.projectId ||
        parsed.data.payload.videoId !== video.id
      )
        return null;
      return { action: "create", key: value.key, body: parsed.data };
    }
    if (value.action === "replace") {
      const body = replaceInput.safeParse(value.body);
      const id = intentId.safeParse(value.id);
      if (
        id.success &&
        body.success &&
        body.data.projectId === video.projectId &&
        body.data.payload.videoId === video.id
      )
        return {
          action: "replace",
          key: value.key,
          id: id.data,
          body: body.data,
        };
    }
    if (value.action === "cancel" || value.action === "retry") {
      const body = actionInput.safeParse(value.body);
      const id = intentId.safeParse(value.id);
      if (body.success && id.success)
        return {
          action: value.action,
          key: value.key,
          id: id.data,
          body: body.data,
        };
    }
  } catch {
    return null;
  }
  return null;
}

type Draft = {
  caption: string;
  mode: PublishInput["mode"];
  localTime: string;
  timezone: string | null;
  utcOffset: string;
  edit: { id: string; revision: number } | null;
};
const blankDraft: Draft = {
  caption: "",
  mode: "now",
  localTime: "",
  timezone: null,
  utcOffset: "",
  edit: null,
};

function readDraft(key: string): Draft {
  try {
    const raw = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (
      raw &&
      typeof raw.caption === "string" &&
      raw.caption.length <= captionLimit * 2 &&
      (raw.mode === "now" || raw.mode === "schedule") &&
      typeof raw.localTime === "string" &&
      raw.localTime.length <= 16 &&
      (raw.timezone === null ||
        (typeof raw.timezone === "string" && raw.timezone.length <= 100)) &&
      typeof raw.utcOffset === "string" &&
      raw.utcOffset.length <= 6 &&
      (raw.edit === null ||
        (intentId.safeParse(raw.edit?.id).success &&
          Number.isInteger(raw.edit.revision)))
    )
      return raw;
  } catch {
    // Scheduling works in the current tab even when draft restoration is unavailable.
  }
  return blankDraft;
}

function scheduleLabel(selection: {
  localTime: string;
  timezone: string;
  utcOffset: string;
}) {
  return `${selection.localTime.replace("T", " ")} (${selection.timezone}, UTC${selection.utcOffset})`;
}

export function InstagramPublishing({
  video,
  ownerId,
  enabled,
  settingsUrl,
  focusedPublication,
}: {
  video: VideoView;
  ownerId: string;
  enabled: boolean;
  settingsUrl?: string;
  focusedPublication?: string;
}) {
  const storageKey = `videxplain:publish:v1:${ownerId}:${video.id}`;
  const connectionSettingsUrl =
    settingsUrl ?? `/settings/instagram?project=${video.projectId}`;
  const [connection, setConnection] = useState<Connection>(null);
  const [history, setHistory] = useState<PublishIntentView[]>([]);
  const draftKey = `${storageKey}:schedule-draft`;
  const [draft, setDraft] = useState<Draft>(blankDraft);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [defaultTimezone, setDefaultTimezone] = useState("Asia/Kolkata");
  const [cursor, setCursor] = useState<string | null>(null);
  const [confirmedPublication, setConfirmedPublication] = useState<
    string | null
  >(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [historyReady, setHistoryReady] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const historyUrl = `/api/projects/${video.projectId}/publish-intents?limit=30${focusedPublication ? `&focus=${focusedPublication}` : ""}`;

  useEffect(() => {
    setDraft(readDraft(draftKey));
    setDraftLoaded(true);
    const controller = new AbortController();
    const browserTimezone =
      Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";
    setDefaultTimezone(browserTimezone);
    if (enabled)
      projectApi<{ data: { timezone: string; revision: number } }>(
        "/api/preferences",
        {
          signal: controller.signal,
          headers: { "X-Studio-Account": ownerId },
        },
      )
        .then(({ data }) => {
          if (!controller.signal.aborted && data.revision > 0)
            setDefaultTimezone(data.timezone);
        })
        .catch(() => {});
    return () => controller.abort();
  }, [draftKey, enabled, ownerId]);

  useEffect(() => {
    if (!draftLoaded) return;
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(draft));
    } catch {
      // Request recovery handles storage separately before accepting a post.
    }
  }, [draft, draftKey, draftLoaded]);

  useEffect(() => {
    setPending(storedCommand(storageKey, video));
  }, [storageKey, video]);

  // The user can refresh the connection and progress after returning from Instagram.
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh triggers a new snapshot.
  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    Promise.allSettled([
      projectApi<{ data: Connection }>("/api/instagram/connection", {
        ...options,
        headers: { "X-Studio-Account": ownerId },
      }),
      projectApi<PublishHistory>(historyUrl, options),
    ]).then(([account, result]) => {
      if (controller.signal.aborted) return;
      setConnection(
        account.status === "fulfilled" ? account.value.data : null,
      );
      setHistoryReady(
        account.status === "fulfilled" && result.status === "fulfilled",
      );
      if (result.status === "fulfilled") {
        setHistory(result.value.data);
        setCursor(result.value.page.nextCursor);
      }
      setLoading(false);
    });
    return () => controller.abort();
  }, [historyUrl, ownerId, refresh]);

  const active =
    enabled &&
    history.some(
      (row) =>
        progressing.has(row.state) ||
        (row.providerMediaId &&
          !row.permalink &&
          row.publishedAt &&
          Date.now() - Date.parse(row.publishedAt) < 60_000),
    );
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      projectApi<PublishHistory>(historyUrl, { signal: controller.signal })
        .then(({ data }) => {
          if (!controller.signal.aborted && !inFlight.current)
            setHistory((rows) => [
              ...data,
              ...rows.filter(
                (row) => !data.some((fresh) => fresh.id === row.id),
              ),
            ]);
        })
        .catch(() => {});
    }, 20_000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [active, historyUrl]);

  async function send(command: Pending) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNotice("");
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(command));
      setPending(command);
    } catch {
      setNotice(
        "This tab could not save publication recovery. Allow session storage and try again.",
      );
      inFlight.current = false;
      setBusy(false);
      return;
    }
    const url =
      command.action === "create"
        ? endpoint
        : command.action === "replace"
          ? `${endpoint}/${command.id}`
          : `${endpoint}/${command.id}/${command.action}`;
    try {
      const { data } = await projectApi<{ data: PublishIntentView }>(
        url,
        jsonCommand(
          command.action === "replace" ? "PATCH" : "POST",
          command.body,
          command.key,
          ownerId,
        ),
      );
      setHistory((rows) => [
        data,
        ...rows.filter((row) => row.id !== data.id),
      ]);
      sessionStorage.removeItem(storageKey);
      setPending(null);
      setConfirmedPublication(null);
      if (command.action === "create" || command.action === "replace")
        setDraft(blankDraft);
    } catch (error) {
      if (
        error instanceof ProjectRequestError &&
        error.code &&
        rejected.has(error.code)
      ) {
        sessionStorage.removeItem(storageKey);
        setPending(null);
        setConfirmedPublication(null);
        setRefresh((value) => value + 1);
        setNotice(error.message);
      } else {
        setNotice(
          "The request result is unconfirmed. Check the saved request before sending another.",
        );
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const { caption, mode, localTime, edit } = draft;
  const timezone = draft.timezone ?? defaultTimezone;
  const choices = useMemo(
    () => scheduleChoices(localTime, timezone),
    [localTime, timezone],
  );
  const selected =
    choices?.length === 1
      ? choices[0]
      : choices?.find(({ utcOffset }) => utcOffset === draft.utcOffset);
  const timing =
    mode === "now"
      ? { mode }
      : selected
        ? {
            mode,
            schedule: { localTime, timezone, utcOffset: selected.utcOffset },
          }
        : null;
  const currentAccount = connection?.account;
  const proposed =
    timing && video.approval && connection && currentAccount
      ? {
          ...timing,
          projectId: video.projectId,
          confirm: true,
          payload: {
            videoId: video.id,
            videoApprovalId: video.approval.id,
            expectedOutputHash: video.outputHash,
            destination: {
              connectionId: connection.id,
              instagramUserId: currentAccount.id,
              destinationEpoch: connection.destinationEpoch,
            },
            caption,
          },
        }
      : null;
  const confirmation = proposed
    ? JSON.stringify([proposed, currentAccount?.username, edit])
    : null;
  const confirmed =
    confirmation !== null && confirmedPublication === confirmation;
  const existing = history.some(
    (row) =>
      row.videoId === video.id &&
      row.destination.instagramUserId === currentAccount?.id &&
      row.id !== edit?.id,
  );
  const currentEdit = edit
    ? history.find((row) => row.id === edit.id)
    : undefined;
  const staleEdit =
    !!edit &&
    (!currentEdit?.actions.edit || currentEdit.revision !== edit.revision);
  const ready =
    enabled &&
    historyReady &&
    connection?.publishingAvailable &&
    currentAccount &&
    video.approval;
  const count = [...caption].length;
  const canPost = ready && !pending && (!existing || !!edit);

  function updateDraft(changes: Partial<Draft>) {
    setDraft((value) => ({ ...value, ...changes }));
    setConfirmedPublication(null);
  }

  function editPublication(row: PublishIntentView) {
    updateDraft({
      edit: { id: row.id, revision: row.revision },
      caption: row.caption,
      mode: row.mode,
      localTime: row.schedule?.localTime ?? "",
      timezone: row.schedule?.timezone ?? null,
      utcOffset: row.schedule?.utcOffset ?? "",
    });
    setNotice("");
    requestAnimationFrame(() =>
      document.getElementById("instagram-post-caption")?.focus(),
    );
  }

  async function loadEarlier() {
    if (!cursor || busy || inFlight.current) return;
    setBusy(true);
    try {
      const page = await projectApi<PublishHistory>(
        `${historyUrl}&cursor=${encodeURIComponent(cursor)}`,
      );
      setHistory((rows) => [
        ...rows,
        ...page.data.filter(
          (row) => !rows.some((known) => known.id === row.id),
        ),
      ]);
      setCursor(page.page.nextCursor);
    } catch {
      setNotice("Could not load older publications.");
    } finally {
      setBusy(false);
    }
  }

  function post() {
    if (!proposed || !canPost || !confirmed || staleEdit || existing) return;
    const key = crypto.randomUUID();
    if (edit) {
      const input = replaceInput.safeParse({
        ...proposed,
        expectedRevision: edit.revision,
      });
      if (input.success) {
        void send({
          action: "replace",
          id: edit.id,
          body: input.data,
          key,
        });
        return;
      }
    } else {
      const input = createInput.safeParse(proposed);
      if (input.success) {
        void send({ action: "create", body: input.data, key });
        return;
      }
    }
    setNotice("Check the caption and publishing details.");
  }

  function act(action: PublishAction, row: PublishIntentView) {
    if (pending || busy) return;
    const description =
      action === "cancel"
        ? "Cancel this publication?"
        : `Retry the saved video and caption for @${row.destination.usernameAtApproval}?`;
    if (!window.confirm(description)) return;
    void send({
      action,
      id: row.id,
      body: { expectedRevision: row.revision, confirm: true },
      key: crypto.randomUUID(),
    });
  }

  return (
    <section
      className="studio-card storyboard-status"
      id="instagram-publishing"
      aria-label="Instagram publishing"
    >
      <h2>Publish to Instagram</h2>
      {!video.approval && (
        <p>Approve this video version to post it as a Reel.</p>
      )}
      {!enabled && <p>Instagram publishing is currently unavailable.</p>}
      {enabled && loading && (
        <p role="status">Checking Instagram availability…</p>
      )}
      {enabled && !loading && !historyReady && (
        <p role="status">Could not load Instagram publishing.</p>
      )}
      {enabled && historyReady && !connection?.publishingAvailable && (
        <a
          className="button button-secondary"
          href={connectionSettingsUrl}
        >
          {currentAccount ? "Reconnect Instagram" : "Connect Instagram"}
        </a>
      )}
      <div className="workspace-actions">
        {(enabled || history.length > 0) && (
          <button
            className="button button-secondary"
            type="button"
            disabled={busy || loading}
            onClick={() => {
              setConfirmedPublication(null);
              setRefresh((value) => value + 1);
            }}
          >
            Refresh publishing status
          </button>
        )}
        {pending && (
          <button
            className="button button-secondary"
            type="button"
            disabled={busy}
            onClick={() => void send(pending)}
          >
            Check saved request
          </button>
        )}
      </div>
      {notice && <p role="status">{notice}</p>}
      {canPost && (
        <form
          className="storyboard-fields"
          onSubmit={(event) => {
            event.preventDefault();
            post();
          }}
        >
          <p>
            {edit ? "Replace the saved publication with " : "Post "}
            <strong>{video.title}</strong> to{" "}
            <strong>@{currentAccount.username}</strong>.
          </p>
          {currentEdit && (
            <p>
              Saved publication: {currentEdit.title} to @
              {currentEdit.destination.usernameAtApproval}
              {currentEdit.schedule &&
                ` on ${scheduleLabel(currentEdit.schedule)}`}
              .
            </p>
          )}
          {staleEdit && (
            <p role="status">
              The saved publication changed. Review the latest revision
              before saving again.
            </p>
          )}
          {staleEdit && currentEdit?.actions.edit && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() =>
                updateDraft({
                  edit: {
                    id: currentEdit.id,
                    revision: currentEdit.revision,
                  },
                })
              }
            >
              Review latest saved revision
            </button>
          )}
          {existing && (
            <p>
              This video already has a publication for the selected
              Instagram account.
            </p>
          )}
          <label htmlFor="instagram-post-caption">Instagram caption</label>
          <textarea
            id="instagram-post-caption"
            rows={4}
            value={caption}
            disabled={busy}
            aria-describedby="instagram-caption-count"
            maxLength={captionLimit * 2}
            onChange={(event) =>
              updateDraft({ caption: event.target.value })
            }
          />
          <p id="instagram-caption-count">
            {count} / {captionLimit}
          </p>
          <fieldset className="publish-mode">
            <legend>When to publish</legend>
            <div className="workspace-actions">
              <button
                type="button"
                className="button button-secondary"
                aria-pressed={mode === "now"}
                disabled={busy}
                onClick={() => updateDraft({ mode: "now" })}
              >
                Post now
              </button>
              <button
                type="button"
                className="button button-secondary"
                aria-pressed={mode === "schedule"}
                disabled={busy}
                onClick={() => updateDraft({ mode: "schedule" })}
              >
                Schedule
              </button>
            </div>
          </fieldset>
          {mode === "schedule" && (
            <>
              <label htmlFor="instagram-local-time">
                Local publish time
              </label>
              <input
                id="instagram-local-time"
                type="datetime-local"
                value={localTime}
                required
                disabled={busy}
                onChange={(event) =>
                  updateDraft({
                    localTime: event.target.value,
                    timezone,
                    utcOffset: "",
                  })
                }
              />
              <label htmlFor="instagram-timezone">Timezone</label>
              <input
                id="instagram-timezone"
                value={timezone}
                required
                disabled={busy}
                maxLength={100}
                list="instagram-timezone-options"
                spellCheck={false}
                onChange={(event) =>
                  updateDraft({
                    timezone: event.target.value,
                    utcOffset: "",
                  })
                }
              />
              <datalist id="instagram-timezone-options">
                {[
                  ...new Set([
                    "UTC",
                    defaultTimezone,
                    ...(typeof Intl.supportedValuesOf === "function"
                      ? Intl.supportedValuesOf("timeZone")
                      : []),
                  ]),
                ].map((zone) => (
                  <option value={zone} key={zone} />
                ))}
              </datalist>
              {localTime && choices === null && (
                <p>Enter a valid local time and IANA timezone.</p>
              )}
              {choices?.length === 0 && (
                <p>This local time does not exist in that timezone.</p>
              )}
              {choices && choices.length > 1 && (
                <>
                  <label htmlFor="instagram-offset">
                    This time occurs twice. Choose the UTC offset.
                  </label>
                  <select
                    id="instagram-offset"
                    required
                    disabled={busy}
                    value={draft.utcOffset}
                    onChange={(event) =>
                      updateDraft({ utcOffset: event.target.value })
                    }
                  >
                    <option value="">Choose an occurrence</option>
                    {choices.map((choice, index) => (
                      <option
                        key={choice.utcOffset}
                        value={choice.utcOffset}
                      >
                        {index === 0 ? "First" : "Second"} occurrence (UTC
                        {choice.utcOffset})
                      </option>
                    ))}
                  </select>
                </>
              )}
              {selected && (
                <p>
                  Publish on{" "}
                  <time dateTime={selected.utc.toISOString()}>
                    {scheduleLabel(selected)}
                  </time>
                  .
                </p>
              )}
            </>
          )}
          <label className="publish-confirmation">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={busy || confirmation === null}
              onChange={(event) =>
                setConfirmedPublication(
                  event.target.checked ? confirmation : null,
                )
              }
            />{" "}
            {mode === "schedule"
              ? "I confirm this video version, account, caption, and scheduled time."
              : "I confirm this video version, account, and caption."}
          </label>
          <div className="workspace-actions">
            <button
              type="submit"
              className="button button-primary"
              disabled={
                !confirmed ||
                busy ||
                count > captionLimit ||
                staleEdit ||
                existing ||
                (mode === "schedule" && !selected)
              }
            >
              {mode === "schedule"
                ? edit
                  ? "Save schedule"
                  : "Schedule Reel"
                : "Post now"}
            </button>
            {edit && (
              <button
                type="button"
                className="button button-secondary"
                disabled={busy}
                onClick={() => updateDraft({ ...blankDraft })}
              >
                Discard edits
              </button>
            )}
          </div>
        </form>
      )}
      {history.map((row) => (
        <div key={row.id}>
          <h3>
            {row.title} · @{row.destination.usernameAtApproval}
          </h3>
          <p role="status">{labels[row.state]}</p>
          {row.schedule && (
            <p>
              <time dateTime={row.schedule.utc}>
                {scheduleLabel(row.schedule)}
              </time>
            </p>
          )}
          {row.caption && <p className="publish-caption">{row.caption}</p>}
          {row.permalink && (
            <a href={row.permalink} target="_blank" rel="noreferrer">
              View Reel on Instagram
            </a>
          )}
          {row.state === "published" && !row.permalink && (
            <p>Instagram confirmed the post. The link is unavailable.</p>
          )}
          {row.state === "paused_auth" && (
            <p>
              <a href={connectionSettingsUrl}>
                Reconnect the approved account in Settings
              </a>
            </p>
          )}
          {row.state === "needs_attention" && (
            <p>
              Check the Instagram account for the Reel before posting again.
            </p>
          )}
          {row.errorCode === "DELIVERY_WINDOW_EXPIRED" && (
            <p>The publish window expired. Review a new publish time.</p>
          )}
          <div className="workspace-actions">
            {ready && row.actions.edit && (
              <button
                type="button"
                className="button button-secondary"
                disabled={busy || !!pending}
                onClick={() => editPublication(row)}
              >
                Edit / reschedule
              </button>
            )}
            {row.actions.cancel && (
              <button
                type="button"
                className="button button-secondary"
                disabled={busy || !!pending}
                onClick={() => act("cancel", row)}
              >
                Cancel publication
              </button>
            )}
            {row.actions.retry &&
              connection?.publishingAvailable &&
              currentAccount?.id === row.destination.instagramUserId && (
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={busy || !!pending}
                  onClick={() => act("retry", row)}
                >
                  Retry publication
                </button>
              )}
          </div>
        </div>
      ))}
      {cursor && (
        <button
          type="button"
          className="button button-secondary"
          disabled={busy}
          onClick={() => void loadEarlier()}
        >
          Load older publications
        </button>
      )}
    </section>
  );
}
