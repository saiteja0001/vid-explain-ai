import { isDeepStrictEqual } from "node:util";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ApplyStoryboard } from "@/components/apply-storyboard";
import { GenerationPanel } from "@/components/generation-panel";
import { ProjectNavigation } from "@/components/project-navigation";
import { ScenePreview } from "@/components/scene-preview";
import { SiteShell } from "@/components/site-shell";
import {
  RevisionPanel,
  StoryboardApproval,
} from "@/components/storyboard-version-actions";
import { getWebAuth, readAdmittedSession } from "@/src/auth/runtime";
import { HttpError } from "@/src/http";
import { getIdeaDraft } from "@/src/projects/repository";
import type { Plan } from "@/src/storyboards/contracts";
import { ensureStoryboardVersionSchemas } from "@/src/storyboards/version-migrations";
import { getStoryboard, storyboardId } from "@/src/storyboards/repository";
import { compareStoryboardScenes } from "@/src/storyboards/version-views";

export const metadata = { title: "Storyboard" };

function CompareScene({
  label,
  scene,
}: {
  label: string;
  scene?: Plan["scenes"][number];
}) {
  return (
    <div>
      <h2>
        {label}
        {scene && ` · ${scene.title}`}
      </h2>
      {scene ? (
        <>
          {scene.kicker && <p>{scene.kicker}</p>}
          <ScenePreview visual={scene.visual} />
          <p className="storyboard-narration">{scene.narration}</p>
          {scene.events.length > 0 && (
            <details>
              <summary>Motion cues</summary>
              <ul>
                {scene.events.map(
                  ({ id, action, targetId, cue, durationMs }) => (
                    <li key={id}>
                      {action} {targetId} on “{cue.phrase}” (occurrence{" "}
                      {cue.occurrence}, offset {cue.offsetMs} ms, duration{" "}
                      {durationMs} ms)
                    </li>
                  ),
                )}
              </ul>
            </details>
          )}
          {scene.pronunciation.length > 0 && (
            <details>
              <summary>Pronunciation</summary>
              <ul>
                {scene.pronunciation.map(({ phrase, occurrence, spokenAs }) => (
                  <li key={JSON.stringify([phrase, occurrence])}>
                    “{phrase}” (occurrence {occurrence}) → “{spokenAs}”
                  </li>
                ))}
              </ul>
            </details>
          )}
          {scene.sourceIds.length > 0 && (
            <p>Source references · {scene.sourceIds.join(", ")}</p>
          )}
        </>
      ) : (
        <p>This version has no matching scene.</p>
      )}
    </div>
  );
}

export default async function StoryboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  const session = await readAdmittedSession(await headers());
  if (session.status !== "active") redirect("/sign-in");
  const id = storyboardId.safeParse((await params).id);
  if (!id.success) notFound();
  const { db } = await getWebAuth();
  await ensureStoryboardVersionSchemas(db);
  try {
    const ownerId = session.data.user.id;
    const storyboard = await getStoryboard(db, ownerId, id.data);
    const draft = await getIdeaDraft(db, ownerId, storyboard.projectId);
    const editorUrl = `/projects/${storyboard.projectId}/storyboard`;
    const owner = { ownerId, projectId: storyboard.projectId };
    const matchesWorkingCopy =
      !draft.planStale &&
      isDeepStrictEqual(draft.editablePlan, storyboard.content);
    const isSource = draft.sourceStoryboardId === storyboard.id;
    const exactCopy = isSource && matchesWorkingCopy;
    const current = !storyboard.stale || exactCopy;
    const fromEditor =
      (await searchParams).from === "editor" &&
      (isSource || (current && matchesWorkingCopy));
    const approved = storyboard.state === "approved";
    const renderingEnabled = process.env.VIDEO_RENDER_MODE === "local";
    const parent = storyboard.parentId
      ? await getStoryboard(db, ownerId, storyboard.parentId)
      : null;
    const compare = parent?.projectId === storyboard.projectId ? parent : null;
    const sceneChanges = compare
      ? compareStoryboardScenes(compare.content, storyboard.content)
      : [];
    return (
      <SiteShell
        workspace
        fullNavigation
        navigation={
          <a
            className="navigation-link"
            href={fromEditor ? editorUrl : "/dashboard"}
          >
            {fromEditor ? "Back to editor" : "Project library"}
          </a>
        }
      >
        <section className="content-state studio-page">
          <div className="studio-heading">
            <h1>{storyboard.title}</h1>
            <p>
              {fromEditor && isSource
                ? "Saved source version"
                : "Storyboard review"}
            </p>
            <ProjectNavigation
              projectId={storyboard.projectId}
              current="storyboard"
            />
          </div>
          <div className="studio-columns storyboard-layout">
            <aside
              className="storyboard-sidebar"
              aria-label="Storyboard actions"
            >
              {!current && (
                <section className="studio-card storyboard-next-action">
                  <h2>Restore this version</h2>
                  <p>
                    This version uses an earlier idea. Restore it to the editor
                    and review it against the current idea before continuing.
                  </p>
                  <ApplyStoryboard
                    projectId={storyboard.projectId}
                    ownerId={ownerId}
                    storyboardId={storyboard.id}
                    contentHash={storyboard.contentHash}
                    revision={draft.revision}
                    hasWorkingCopy={Boolean(draft.editablePlan)}
                    restore
                  />
                </section>
              )}
              <StoryboardApproval
                owner={owner}
                enabled={current}
                approved={approved}
                input={{
                  storyboardId: storyboard.id,
                  expectedDraftRevision: draft.revision,
                  expectedDraftHash: draft.contentHash,
                  expectedContentHash: storyboard.contentHash,
                  approve: true,
                }}
              />
              <GenerationPanel
                owner={owner}
                renderingEnabled={renderingEnabled}
                storyboardTitle={storyboard.title}
                input={
                  current && storyboard.approvalId
                    ? {
                        storyboardId: storyboard.id,
                        approvalId: storyboard.approvalId,
                        expectedDraftRevision: draft.revision,
                        expectedDraftHash: draft.contentHash,
                        expectedContentHash: storyboard.contentHash,
                        confirm: true,
                      }
                    : null
                }
              />
              {current && !fromEditor && (
                <section className="studio-card">
                  <h2>Need to make changes?</h2>
                  <ApplyStoryboard
                    projectId={storyboard.projectId}
                    ownerId={ownerId}
                    storyboardId={storyboard.id}
                    contentHash={storyboard.contentHash}
                    revision={draft.revision}
                    hasWorkingCopy={Boolean(draft.editablePlan)}
                    primary={false}
                  />
                </section>
              )}
            </aside>
            <div className="storyboard-main">
              <section className="studio-card storyboard-overview">
                <h2>Learning objective</h2>
                <p>{storyboard.content.learningObjective}</p>
                <p className="studio-metric">
                  {storyboard.content.scenes.length} scenes ·{" "}
                  {Math.round(storyboard.estimatedDurationSeconds)}s estimated
                  narration
                </p>
                {storyboard.changeSummary && <p>{storyboard.changeSummary}</p>}
                {fromEditor && isSource && !matchesWorkingCopy && (
                  <p>
                    This is the saved source. Open the editor and choose Save
                    and review to move your working edits to approval.
                  </p>
                )}
              </section>
              {compare && (
                <details className="studio-card version-panel">
                  <summary>Compare with previous version</summary>
                  <p>
                    <a href={`/storyboards/${compare.id}`}>
                      Open previous version
                    </a>
                  </p>
                  {compare.title !== storyboard.title && (
                    <p>Previous title · {compare.title}</p>
                  )}
                  {compare.content.learningObjective !==
                    storyboard.content.learningObjective && (
                    <p>
                      Previous objective · {compare.content.learningObjective}
                    </p>
                  )}
                  {!isDeepStrictEqual(
                    compare.content.sources,
                    storyboard.content.sources,
                  ) && (
                    <details>
                      <summary>Compare sources</summary>
                      <div className="version-comparison">
                        <div>
                          <h2>Previous sources</h2>
                          <ul>
                            {compare.content.sources.map(({ id, text }) => (
                              <li key={id}>
                                {id} · {text}
                              </li>
                            ))}
                          </ul>
                        </div>
                        <div>
                          <h2>This version’s sources</h2>
                          <ul>
                            {storyboard.content.sources.map(({ id, text }) => (
                              <li key={id}>
                                {id} · {text}
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    </details>
                  )}
                  {sceneChanges.length === 0 && (
                    <p>No scenes changed in this version.</p>
                  )}
                  {sceneChanges.map(({ id, previous, current, reordered }) => (
                    <section
                      className="version-comparison"
                      key={id}
                      aria-label={`Changes in ${current?.title ?? previous?.title ?? id}`}
                    >
                      <CompareScene label="Previous" scene={previous} />
                      <CompareScene
                        label={
                          current ? "This version" : "Removed from this version"
                        }
                        scene={current}
                      />
                      {reordered && <p>Scene order changed.</p>}
                    </section>
                  ))}
                </details>
              )}
              <ol className="storyboard-scenes">
                {storyboard.content.scenes.map((scene, index) => (
                  <li className="studio-card storyboard-scene" key={scene.id}>
                    <header className="scene-heading">
                      <div>
                        <p className="scene-label">Scene {index + 1}</p>
                        <h2>{scene.title}</h2>
                      </div>
                    </header>
                    {scene.kicker && (
                      <p className="scene-kicker">{scene.kicker}</p>
                    )}
                    <ScenePreview visual={scene.visual} />
                    <div className="scene-narration">
                      <h3>Narration</h3>
                      <p className="storyboard-narration">{scene.narration}</p>
                    </div>
                  </li>
                ))}
              </ol>
              <RevisionPanel
                owner={owner}
                source={{
                  id: storyboard.id,
                  contentHash: storyboard.contentHash,
                  scenes: storyboard.content.scenes.map(({ id, title }) => ({
                    id,
                    title,
                  })),
                }}
                revision={draft.revision}
                enabled={current}
              />
            </div>
          </div>
        </section>
      </SiteShell>
    );
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) notFound();
    throw error;
  }
}
