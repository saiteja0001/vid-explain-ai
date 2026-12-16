"use client";

import { useCallback, useEffect, useState } from "react";
import { IdeaSuggestions } from "./idea-suggestions";
import { jsonCommand, projectApi, ProjectRequestError } from "./project-api";
import { StoryboardGeneration } from "./storyboard-generation";
import { VoicePreview } from "./voice-preview";

const fields = [
  { key: "topic", name: "Topic", limit: 2_000 },
  { key: "audience", name: "Audience", limit: 200 },
  { key: "notes", name: "Notes", limit: 20_000 },
] as const;
type Inputs = Record<(typeof fields)[number]["key"], string> & {
  voicePreset: string;
};
type Draft = Inputs & {
  revision: number;
  editablePlan: unknown;
  sourceStoryboardId: string | null;
  planStale: boolean;
};
const sameInputs = (left: Inputs, right: Inputs) =>
  left.voicePreset === right.voicePreset &&
  fields.every(({ key }) => left[key] === right[key]);
const editable = ({ topic, audience, notes, voicePreset }: Draft): Inputs => ({
  topic,
  audience,
  notes,
  voicePreset,
});
type FailedSave = {
  expectedRevision: number;
  attempted: Inputs;
  message: string;
};

export function IdeaEditor({
  initial,
  availableStoryboardId,
  projectId,
  ownerId,
  voice,
}: {
  initial: Draft;
  availableStoryboardId: string | null;
  projectId: string;
  ownerId: string;
  voice: { id: string; name: string; previewPath: string };
}) {
  const [saved, setSaved] = useState(initial);
  const [text, setText] = useState(() => editable(initial));
  const [saving, setSaving] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [failure, setFailure] = useState<FailedSave | null>(null);
  const [remote, setRemote] = useState<Draft | null>(null);
  const [forceSave, setForceSave] = useState(false);
  const url = `/api/projects/${projectId}/draft`;
  const dirty = forceSave || !sameInputs(text, saved);
  const settled = !dirty && !saving && !failure && !remote;
  const tooLong = fields.find(
    ({ key, limit }) => [...text[key]].length > limit,
  );

  const save = useCallback(async () => {
    const expectedRevision = saved.revision;
    const attempted = text;
    setSaving(true);
    try {
      const { data } = await projectApi<{ data: Draft }>(
        url,
        jsonCommand(
          "PATCH",
          { expectedRevision, changes: attempted },
          undefined,
          ownerId,
        ),
      );
      if (
        data.revision !== expectedRevision + 1 ||
        !sameInputs(data, attempted)
      ) {
        throw new Error("The save response did not match the submitted idea.");
      }
      setSaved(data);
      setForceSave(false);
    } catch (error) {
      setFailure({
        expectedRevision,
        attempted,
        message:
          error instanceof ProjectRequestError
            ? error.message
            : "The save could not be confirmed.",
      });
    } finally {
      setSaving(false);
    }
  }, [ownerId, saved.revision, text, url]);

  useEffect(() => {
    if (!dirty || saving || failure || remote || tooLong) return;
    const timer = window.setTimeout(() => {
      void save();
    }, 800);
    return () => window.clearTimeout(timer);
  }, [dirty, failure, remote, save, saving, tooLong]);

  useEffect(() => {
    if (!dirty && !saving && !failure && !remote) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, failure, remote, saving]);

  async function recover() {
    if (!failure || recovering) return;
    setRecovering(true);
    try {
      const { data } = await projectApi<{ data: Draft }>(url);
      if (
        data.revision > failure.expectedRevision &&
        sameInputs(data, failure.attempted)
      ) {
        setSaved(data);
        setForceSave(false);
      } else if (
        data.revision === failure.expectedRevision &&
        sameInputs(data, saved)
      ) {
        // A late server response can still commit. Retain the original CAS guard.
        setForceSave(true);
      } else {
        setRemote(data);
      }
      setFailure(null);
    } catch {
      setFailure({
        ...failure,
        message: "Could not check the saved idea. Your edits are still here.",
      });
    } finally {
      setRecovering(false);
    }
  }

  function chooseRemote(keepLocal: boolean) {
    if (!remote) return;
    setSaved(remote);
    if (!keepLocal) setText(editable(remote));
    else if (text.voicePreset !== voice.id)
      setText({ ...text, voicePreset: remote.voicePreset });
    setForceSave(false);
    setRemote(null);
  }

  return (
    <div className="studio-columns idea-studio">
      <div className="studio-card session-form idea-fields">
        <h2>Shape your explainer brief</h2>
        {fields.map(({ key, name }) => (
          <label key={key}>
            {name}
            <textarea
              rows={key === "notes" ? 7 : 2}
              value={text[key]}
              onChange={(event) =>
                setText({ ...text, [key]: event.target.value })
              }
            />
          </label>
        ))}
        <label>
          Narrator
          <select
            value={text.voicePreset}
            onChange={(event) =>
              setText({ ...text, voicePreset: event.target.value })
            }
          >
            {text.voicePreset !== voice.id && (
              <option value={text.voicePreset}>Previously saved voice</option>
            )}
            <option value={voice.id}>{voice.name}</option>
          </select>
        </label>
        {text.voicePreset === voice.id && (
          <VoicePreview path={voice.previewPath} label={voice.name} />
        )}
        <p role="status">
          {saving
            ? "Saving…"
            : remote
              ? "Review the newer version"
              : failure
                ? "Save not confirmed"
                : dirty
                  ? "Unsaved changes"
                  : "Saved"}
        </p>
        {tooLong && (
          <p role="alert">
            {tooLong.name} must be at most {tooLong.limit.toLocaleString()}{" "}
            characters.
          </p>
        )}
        {failure && (
          <>
            <p role="alert">{failure.message}</p>
            <button
              type="button"
              className="navigation-link"
              disabled={recovering}
              onClick={recover}
            >
              {recovering ? "Checking…" : "Check saved version"}
            </button>
          </>
        )}
        {remote && (
          <section aria-label="Latest saved idea">
            <h2>There’s a newer saved version</h2>
            <dl className="draft-comparison">
              {fields.map(({ key, name }) => (
                <div key={key}>
                  <dt>{name}</dt>
                  <dd>{remote[key] || "Empty"}</dd>
                </div>
              ))}
              <div>
                <dt>Narrator</dt>
                <dd>
                  {remote.voicePreset === voice.id
                    ? voice.name
                    : "Previously saved voice"}
                </dd>
              </div>
            </dl>
            <div className="project-actions">
              <button
                type="button"
                className="navigation-link"
                onClick={() => chooseRemote(true)}
              >
                Keep my edits
              </button>
              <button
                type="button"
                className="navigation-link"
                onClick={() => chooseRemote(false)}
              >
                Use saved version
              </button>
            </div>
          </section>
        )}
      </div>
      <aside className="idea-tools">
        <IdeaSuggestions
          projectId={projectId}
          ownerId={ownerId}
          revision={saved.revision}
          settled={settled}
          onUseIdea={(topic) => setText((current) => ({ ...current, topic }))}
        />
        <StoryboardGeneration
          projectId={projectId}
          ownerId={ownerId}
          revision={saved.revision}
          availableStoryboardId={
            saved.revision === initial.revision ? availableStoryboardId : null
          }
          workingStoryboardId={
            saved.planStale ? null : saved.sourceStoryboardId
          }
          hasWorkingStoryboard={Boolean(saved.editablePlan) && !saved.planStale}
          planStale={saved.planStale}
          canGenerate={
            settled &&
            Boolean(saved.topic.trim()) &&
            saved.voicePreset === voice.id
          }
        />
      </aside>
    </div>
  );
}
