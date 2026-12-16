"use client";

import { useCallback, useEffect, useState } from "react";
import type { Plan } from "@/src/storyboards/contracts";
import { countSceneWords } from "@/src/storyboards/narration";
import { jsonCommand, projectApi, ProjectRequestError } from "./project-api";
import { ScenePreview } from "./scene-preview";
import {
  RevisionPanel,
  SaveStoryboardVersion,
} from "./storyboard-version-actions";

type Issue = { path: string; code: string; message: string };
type Draft = {
  contentHash: string;
  revision: number;
  sourceStoryboardId: string | null;
  editablePlan: Plan | null;
  planStale: boolean;
  voicePreset: string;
  validation: { issues: Issue[] };
};
type Scene = Plan["scenes"][number];
type Visual = Scene["visual"];
const samePlan = (left: Plan | null, right: Plan | null) =>
  JSON.stringify(left) === JSON.stringify(right);
const issueCopy: Record<string, string> = {
  CUE_NOT_FOUND: "A motion cue phrase is missing from the narration.",
  NARRATION_WORD_COUNT: "Aim for 150–225 spoken words across all scenes.",
  PRONUNCIATION_NOT_FOUND:
    "A pronunciation phrase is missing from the narration.",
  PRONUNCIATION_OVERLAP: "Two pronunciation substitutions overlap.",
  MISSING_SCENE_TEXT:
    "Add a scene title and at least 20 characters of narration.",
  MISSING_PLAN_TEXT: "Add a storyboard title and learning objective.",
  SHAPE_TOO_SMALL: "Fill in the required text.",
  SOURCE_TEXT: "The source excerpt no longer matches the idea notes.",
};

function VisualText({
  visual,
  change,
}: {
  visual: Visual;
  change: (visual: Visual) => void;
}) {
  if (visual.component === "flow")
    return visual.data.steps.map((step) => (
      <label key={step.id}>
        Step {step.id}
        <input
          value={step.label}
          maxLength={30}
          onChange={(event) =>
            change({
              ...visual,
              data: {
                ...visual.data,
                steps: visual.data.steps.map((row) =>
                  row.id === step.id
                    ? { ...row, label: event.target.value }
                    : row,
                ),
              },
            })
          }
        />
      </label>
    ));
  if (visual.component === "comparison")
    return (["left", "right"] as const).map((side) => {
      const { heading, points } = visual.data[side];
      return (
        <div className="storyboard-fields" key={side}>
          <label>
            {side === "left" ? "Left" : "Right"} heading
            <input
              value={heading}
              maxLength={18}
              onChange={(event) =>
                change({
                  ...visual,
                  data: {
                    ...visual.data,
                    [side]: { heading: event.target.value, points },
                  },
                })
              }
            />
          </label>
          {points.map((point, position) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: Points are fixed in place while their text changes.
            <label key={position}>
              Point {position + 1}
              <input
                value={point}
                maxLength={26}
                onChange={(event) =>
                  change({
                    ...visual,
                    data: {
                      ...visual.data,
                      [side]: {
                        heading,
                        points: points.map((value, index) =>
                          position === index ? event.target.value : value,
                        ),
                      },
                    },
                  })
                }
              />
            </label>
          ))}
        </div>
      );
    });
  return visual.data.labels.map((label, position) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: Labels are fixed in place while their text changes.
    <label key={position}>
      Label {position + 1}
      <input
        value={label}
        maxLength={30}
        onChange={(event) =>
          change({
            ...visual,
            data: {
              labels: visual.data.labels.map((value, index) =>
                position === index ? event.target.value : value,
              ),
            },
          })
        }
      />
    </label>
  ));
}

function issueText(issue: Issue) {
  return issueCopy[issue.code] ?? issue.message;
}

export function StoryboardEditor({
  initial,
  projectId,
  ownerId,
  reviewVersionId,
  source,
}: {
  initial: Draft;
  projectId: string;
  ownerId: string;
  reviewVersionId: string | null;
  source?: { id: string; contentHash: string; content: Plan };
}) {
  const [saved, setSaved] = useState(initial);
  const [plan, setPlan] = useState(initial.editablePlan);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [failure, setFailure] = useState<{
    attempted: Plan;
    message: string;
  } | null>(null);
  const [remote, setRemote] = useState<Draft | null>(null);
  const [forceSave, setForceSave] = useState(false);
  const dirty = forceSave || !samePlan(plan, saved.editablePlan);
  const settled = !dirty && !saving && !failure && !remote;
  const url = `/api/projects/${projectId}/draft`;

  const save = useCallback(
    async (attempted: Plan) => {
      setSaving(true);
      try {
        const { data } = await projectApi<{ data: Draft }>(
          url,
          jsonCommand(
            "PATCH",
            {
              expectedRevision: saved.revision,
              changes: { editablePlan: attempted },
            },
            undefined,
            ownerId,
          ),
        );
        if (
          data.revision !== saved.revision + 1 ||
          !samePlan(data.editablePlan, attempted)
        )
          throw new Error("The storyboard save could not be verified.");
        setSaved(data);
        setForceSave(false);
      } catch (error) {
        setFailure({
          attempted,
          message:
            error instanceof ProjectRequestError && error.status !== 409
              ? error.message
              : "The storyboard save could not be confirmed.",
        });
      } finally {
        setSaving(false);
      }
    },
    [ownerId, saved.revision, url],
  );

  useEffect(() => {
    if (!plan || !dirty || saving || failure || remote) return;
    const timer = window.setTimeout(() => void save(plan), 800);
    return () => window.clearTimeout(timer);
  }, [dirty, failure, plan, remote, save, saving]);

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
    if (!failure || checking) return;
    setChecking(true);
    try {
      const { data } = await projectApi<{ data: Draft }>(url);
      if (
        data.revision > saved.revision &&
        data.sourceStoryboardId === saved.sourceStoryboardId &&
        samePlan(data.editablePlan, failure.attempted)
      ) {
        setSaved(data);
        setForceSave(false);
      } else if (
        data.revision === saved.revision &&
        samePlan(data.editablePlan, saved.editablePlan)
      ) {
        setForceSave(true);
      } else {
        setRemote(data);
      }
      setFailure(null);
    } catch {
      setFailure({
        ...failure,
        message:
          "Could not check the saved storyboard. Your edits are still here.",
      });
    } finally {
      setChecking(false);
    }
  }

  function resolve(useSaved: boolean) {
    if (!remote) return;
    const compatible =
      remote.sourceStoryboardId === saved.sourceStoryboardId &&
      remote.voicePreset === saved.voicePreset;
    if (!useSaved && !compatible) return;
    if (useSaved) setPlan(remote.editablePlan);
    setSaved(remote);
    setRemote(null);
    setForceSave(false);
  }

  function updateScene(id: string, update: Partial<Scene>) {
    setPlan((current) =>
      current
        ? {
            ...current,
            scenes: current.scenes.map((scene) =>
              scene.id === id ? { ...scene, ...update } : scene,
            ),
          }
        : current,
    );
  }

  if (!plan)
    return (
      <section className="studio-card storyboard-next-action">
        <h2>Start with an idea</h2>
        <p>
          Generate a storyboard in Idea Studio, then open it here to edit the
          scenes.
        </p>
        <a
          className="navigation-link primary-action"
          href={`/projects/${projectId}/idea`}
        >
          Go to Idea
        </a>
      </section>
    );
  const words = plan.scenes.map((scene) => countSceneWords(scene));
  const seconds = (count: number) => Math.round((count * 60) / 150);
  const matchesSource =
    source?.id === saved.sourceStoryboardId && samePlan(plan, source.content);
  const currentReviewId =
    settled && saved.revision === initial.revision ? reviewVersionId : null;
  const savedReviewId =
    settled && !saved.planStale
      ? (currentReviewId ?? (matchesSource ? source?.id : null))
      : null;
  return (
    <div className="studio-columns storyboard-layout">
      <aside className="storyboard-sidebar">
        <section className="studio-card storyboard-status storyboard-next-action">
          <h2>Next step</h2>
          <p>
            {saved.planStale
              ? currentReviewId
                ? "A storyboard is ready for the updated idea. Review that version to continue."
                : "The idea changed. Return to Idea to create a current storyboard."
              : savedReviewId
                ? "Review the saved storyboard to check its approval and video status."
                : "Use Save and review to send these edits to approval. Video preparation opens after approval."}
          </p>
          <p className="studio-metric">
            {plan.scenes.length} scenes ·{" "}
            {seconds(words.reduce((total, count) => total + count, 0))}s
            estimated narration
          </p>
          <p role="status">
            {saving
              ? "Saving…"
              : remote
                ? "Review the saved version"
                : failure
                  ? "Save not confirmed"
                  : dirty
                    ? "Unsaved changes"
                    : "Working edits saved"}
          </p>
          {settled &&
            !saved.planStale &&
            saved.validation.issues.length > 0 && (
              <p className="studio-warning">
                Fix the highlighted storyboard fields to enable saving a
                version.
              </p>
            )}
          {saved.validation.issues
            .filter(
              ({ path }) => !/^editablePlan\.scenes\.\d+(\.|$)/.test(path),
            )
            .map((issue) => (
              <p className="studio-warning" key={`${issue.path}:${issue.code}`}>
                {issueText(issue)}
              </p>
            ))}
          {failure && (
            <>
              <p role="alert">{failure.message}</p>
              <button
                type="button"
                className="navigation-link"
                onClick={recover}
                disabled={checking}
              >
                {checking ? "Checking…" : "Check saved storyboard"}
              </button>
            </>
          )}
          {remote && (
            <>
              <p role="alert">
                Another tab saved{" "}
                {remote.editablePlan?.title || "a different working storyboard"}
                .
              </p>
              {remote.sourceStoryboardId === saved.sourceStoryboardId &&
                remote.voicePreset === saved.voicePreset && (
                  <button
                    type="button"
                    className="navigation-link primary-action"
                    onClick={() => resolve(false)}
                  >
                    Keep my edits
                  </button>
                )}
              <button
                type="button"
                className="navigation-link"
                onClick={() => resolve(true)}
              >
                Use saved storyboard
              </button>
            </>
          )}
          {saved.planStale && (
            <a
              className="navigation-link primary-action"
              href={
                currentReviewId
                  ? `/storyboards/${currentReviewId}`
                  : `/projects/${projectId}/idea`
              }
            >
              {currentReviewId ? "Review updated storyboard" : "Go to Idea"}
            </a>
          )}
          {savedReviewId && (
            <a
              className="navigation-link primary-action"
              href={`/storyboards/${savedReviewId}?from=editor`}
            >
              Review saved version
            </a>
          )}
          <SaveStoryboardVersion
            owner={{ ownerId, projectId }}
            revision={saved.revision}
            hash={saved.contentHash}
            showNewVersion={
              !matchesSource && !savedReviewId && !saved.planStale
            }
            enabled={
              settled &&
              !saved.planStale &&
              saved.validation.issues.length === 0
            }
          />
        </section>
        {source && savedReviewId !== source.id && (
          <section className="studio-card storyboard-status">
            <h2>Source version</h2>
            <p>
              See the saved storyboard that your working copy started from.
              {!saved.planStale &&
                !savedReviewId &&
                " To review your edits, use Save and review above."}
            </p>
            <a
              className="navigation-link"
              href={`/storyboards/${source.id}?from=editor`}
            >
              Review source version
            </a>
          </section>
        )}
        <details className="studio-card storyboard-status">
          <summary>Jump to a scene</summary>
          <nav aria-label="Storyboard scenes">
            <ol>
              {plan.scenes.map((scene, index) => (
                <li key={scene.id}>
                  <a href={`#scene-${scene.id}`}>
                    {scene.title || `Scene ${index + 1}`}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
        </details>
      </aside>
      <div className="storyboard-main">
        <details className="studio-card storyboard-fields">
          <summary>Storyboard title and objective</summary>
          <label>
            Storyboard title
            <input
              maxLength={100}
              value={plan.title}
              onChange={(event) =>
                setPlan({ ...plan, title: event.target.value })
              }
            />
          </label>
          <label>
            Learning objective
            <textarea
              rows={2}
              maxLength={500}
              value={plan.learningObjective}
              onChange={(event) =>
                setPlan({ ...plan, learningObjective: event.target.value })
              }
            />
          </label>
        </details>
        {plan.scenes.map((scene, index) => {
          const path = `editablePlan.scenes.${index}`;
          const issues = saved.validation.issues.filter(
            (issue) => issue.path === path || issue.path.startsWith(`${path}.`),
          );
          return (
            <article
              className="studio-card storyboard-fields storyboard-scene"
              id={`scene-${scene.id}`}
              key={scene.id}
            >
              <header className="scene-heading">
                <div>
                  <p className="scene-label">Scene {index + 1}</p>
                  <h2>{scene.title || "Untitled scene"}</h2>
                </div>
                <span className="studio-metric">
                  {seconds(words[index])}s estimated
                </span>
              </header>
              {issues.map((issue) => (
                <p
                  className="studio-warning"
                  key={`${issue.path}:${issue.code}`}
                >
                  {issueText(issue)}
                </p>
              ))}
              <div className="scene-edit">
                <ScenePreview visual={scene.visual} />
                <label>
                  Narration
                  <textarea
                    rows={5}
                    maxLength={1400}
                    value={scene.narration}
                    onChange={(event) =>
                      updateScene(scene.id, { narration: event.target.value })
                    }
                  />
                </label>
              </div>
              <details className="storyboard-fields">
                <summary>Scene title and on-screen text</summary>
                <label>
                  Scene title
                  <input
                    maxLength={65}
                    value={scene.title}
                    onChange={(event) =>
                      updateScene(scene.id, { title: event.target.value })
                    }
                  />
                </label>
                <label>
                  Kicker
                  <input
                    maxLength={35}
                    value={scene.kicker}
                    onChange={(event) =>
                      updateScene(scene.id, { kicker: event.target.value })
                    }
                  />
                </label>
                <VisualText
                  visual={scene.visual}
                  change={(visual) => updateScene(scene.id, { visual })}
                />
              </details>
            </article>
          );
        })}
        {source && source.id === saved.sourceStoryboardId && (
          <RevisionPanel
            owner={{ ownerId, projectId }}
            revision={saved.revision}
            source={{
              id: source.id,
              contentHash: source.contentHash,
              scenes: source.content.scenes.map(({ id, title }) => ({
                id,
                title,
              })),
            }}
            enabled={
              settled &&
              !saved.planStale &&
              samePlan(saved.editablePlan, source.content)
            }
          />
        )}
      </div>
    </div>
  );
}
