"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import {
  type PreferencePatch,
  type Preferences,
  preferencePatch,
} from "@/src/preferences/contracts";
import { voicePreset } from "@/src/projects/voice";
import { jsonCommand, projectApi, ProjectRequestError } from "./project-api";
import { SignOutButton } from "./sign-out-button";
import { VoicePreview } from "./voice-preview";

type Draft = Pick<Preferences, "timezone" | "defaultVoicePreset">;
const endpoint = "/api/preferences";
const storageError = "This tab could not store save recovery.";
const unconfirmed =
  "Could not confirm the save. Recover it before starting another save.";
const byRevision = (patch: PreferencePatch, saved: Preferences): Draft => ({
  timezone: patch.timezone ?? saved.timezone,
  defaultVoicePreset: patch.defaultVoicePreset ?? saved.defaultVoicePreset,
});

export function PreferencesForm({
  ownerId,
  email,
  timezones,
}: {
  ownerId: string;
  email: string;
  timezones: string[];
}) {
  const storageKey = `videxplain:preferences:v1:${ownerId}`;
  const [saved, setSaved] = useState<Preferences | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pending, setPending] = useState<PreferencePatch | null>(null);
  const [conflict, setConflict] = useState(false);
  const [loading, setLoading] = useState(true);
  const [recoveryReady, setRecoveryReady] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState("");
  const allowLeave = useRef(false);
  const dirty = Boolean(
    draft &&
      saved &&
      (draft.timezone !== saved.timezone ||
        draft.defaultVoicePreset !== saved.defaultVoicePreset),
  );
  const leaving = dirty || Boolean(pending);

  // biome-ignore lint/correctness/useExhaustiveDependencies: Retry loading explicitly restarts this request.
  useEffect(() => {
    const abort = new AbortController();
    let recovery: PreferencePatch | null = null;
    try {
      const text = sessionStorage.getItem(storageKey);
      if (text !== null) recovery = preferencePatch.parse(JSON.parse(text));
      setPending(recovery);
      setRecoveryReady(true);
    } catch {
      setNotice(storageError);
    }
    projectApi<{ data: Preferences }>(endpoint, {
      signal: abort.signal,
      headers: { "X-Studio-Account": ownerId },
    })
      .then(({ data }) => {
        if (abort.signal.aborted) return;
        setSaved(data);
        setDraft(recovery ? byRevision(recovery, data) : data);
      })
      .catch((error: unknown) => {
        if (!abort.signal.aborted)
          setNotice(
            error instanceof ProjectRequestError
              ? error.message
              : "Settings could not be loaded.",
          );
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [storageKey, ownerId, loadAttempt]);

  useEffect(() => {
    if (!leaving) return;
    function warn(event: BeforeUnloadEvent) {
      if (allowLeave.current) return;
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [leaving]);

  async function send(patch: PreferencePatch) {
    setNotice("");
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(patch));
    } catch {
      setNotice(storageError);
      return;
    }
    setPending(patch);
    setWorking(true);
    try {
      const { data } = await projectApi<{ data: Preferences }>(
        endpoint,
        jsonCommand("PATCH", patch, undefined, ownerId),
      );
      if (
        data.revision !== patch.expectedRevision + 1 ||
        (patch.timezone !== undefined && data.timezone !== patch.timezone) ||
        (patch.defaultVoicePreset !== undefined &&
          data.defaultVoicePreset !== patch.defaultVoicePreset)
      )
        throw new Error(unconfirmed);
      sessionStorage.removeItem(storageKey);
      setPending(null);
      setSaved(data);
      setDraft(data);
      setNotice("Settings saved.");
    } catch (error) {
      try {
        if (
          error instanceof ProjectRequestError &&
          error.code === "REVISION_CONFLICT"
        ) {
          const { data } = await projectApi<{ data: Preferences }>(endpoint, {
            headers: { "X-Studio-Account": ownerId },
          });
          sessionStorage.removeItem(storageKey);
          setPending(null);
          setSaved(data);
          setDraft(byRevision(patch, data));
          setConflict(true);
          setNotice(
            "Compare the saved settings with your edits before choosing what to keep.",
          );
        } else if (
          error instanceof ProjectRequestError &&
          error.status === 422
        ) {
          sessionStorage.removeItem(storageKey);
          setPending(null);
          setNotice(error.message);
        } else setNotice(unconfirmed);
      } catch {
        setNotice(unconfirmed);
      }
    } finally {
      setWorking(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !saved ||
      !draft ||
      !dirty ||
      pending ||
      conflict ||
      working ||
      !recoveryReady
    )
      return;
    const timezone = draft.timezone.trim();
    const patch: PreferencePatch = {
      expectedRevision: saved.revision,
      ...(timezone !== saved.timezone && { timezone }),
      ...(draft.defaultVoicePreset !== saved.defaultVoicePreset && {
        defaultVoicePreset: draft.defaultVoicePreset,
      }),
    };
    if (!preferencePatch.safeParse(patch).success) {
      setNotice(
        timezone === saved.timezone
          ? "There are no changes to save."
          : "Enter a timezone of 1–100 characters.",
      );
      return;
    }
    void send(patch);
  }

  function discardEdits() {
    setDraft(saved);
    setConflict(false);
    setNotice("");
  }

  return (
    <div className="preferences-layout">
      <section className="studio-card">
        <h2>Personal preferences</h2>
        {loading && <p role="status">Loading settings…</p>}
        {notice && <p role="status">{notice}</p>}
        {!loading && (!saved || !recoveryReady) && (
          <button
            type="button"
            className="button button-secondary"
            onClick={() => {
              setLoading(true);
              setNotice("");
              setLoadAttempt((attempt) => attempt + 1);
            }}
          >
            Retry loading
          </button>
        )}
        {pending && (
          <div className="version-panel">
            <p>A previous save is awaiting confirmation.</p>
            <button
              type="button"
              className="button button-secondary"
              disabled={working || loading}
              onClick={() => void send(pending)}
            >
              Recover save
            </button>
          </div>
        )}
        {draft && saved && (
          <form className="preferences-fields" onSubmit={submit}>
            <label>
              Timezone
              <input
                list="settings-timezones"
                value={draft.timezone}
                maxLength={100}
                disabled={Boolean(pending) || conflict || working}
                onChange={(event) =>
                  setDraft({ ...draft, timezone: event.target.value })
                }
              />
            </label>
            <datalist id="settings-timezones">
              {timezones.map((zone) => (
                <option key={zone} value={zone} />
              ))}
            </datalist>
            <p>Used as the default timezone when scheduling is available.</p>
            <label>
              Default voice
              <select
                value={draft.defaultVoicePreset}
                disabled={Boolean(pending) || conflict || working}
                onChange={(event) =>
                  setDraft({ ...draft, defaultVoicePreset: event.target.value })
                }
              >
                {draft.defaultVoicePreset !== voicePreset.id && (
                  <option value={draft.defaultVoicePreset} disabled>
                    Unavailable saved voice
                  </option>
                )}
                <option value={voicePreset.id}>{voicePreset.name}</option>
              </select>
            </label>
            <p>Used when you create a project.</p>
            {draft.defaultVoicePreset === voicePreset.id && (
              <VoicePreview
                path={voicePreset.previewPath}
                label={voicePreset.name}
              />
            )}
            {conflict ? (
              <section
                className="version-panel"
                aria-label="Compare preferences"
              >
                <p>
                  <strong>Saved settings</strong> · {saved.timezone} ·{" "}
                  {saved.defaultVoicePreset === voicePreset.id
                    ? voicePreset.name
                    : "Unavailable voice"}
                </p>
                <p>
                  <strong>Your edits</strong> · {draft.timezone} ·{" "}
                  {draft.defaultVoicePreset === voicePreset.id
                    ? voicePreset.name
                    : "Unavailable voice"}
                </p>
                <div className="workspace-actions">
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={discardEdits}
                  >
                    Use saved settings
                  </button>
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => {
                      setConflict(false);
                      setNotice("");
                    }}
                  >
                    Keep my edits
                  </button>
                </div>
              </section>
            ) : (
              <div className="workspace-actions">
                <button
                  type="submit"
                  className="button button-primary"
                  disabled={
                    !dirty || Boolean(pending) || working || !recoveryReady
                  }
                >
                  {working ? "Saving…" : "Save settings"}
                </button>
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={!dirty || Boolean(pending) || working}
                  onClick={discardEdits}
                >
                  Discard edits
                </button>
              </div>
            )}
          </form>
        )}
      </section>
      <section className="studio-card">
        <h2>Account</h2>
        <p>{email}</p>
        <SignOutButton
          confirmSignOut={() =>
            !leaving ||
            window.confirm(
              "Leave Settings with an unfinished save or unsaved edits?",
            )
          }
          onSignedOut={() => {
            allowLeave.current = true;
          }}
        />
      </section>
    </div>
  );
}
