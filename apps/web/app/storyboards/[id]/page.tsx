import { isDeepStrictEqual } from "node:util";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ApplyStoryboard } from "@/components/apply-storyboard";
import { GenerationPanel } from "@/components/generation-panel";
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
}: {
  params: Promise<{ id: string }>;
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
    const owner = { ownerId, projectId: storyboard.projectId };
    const exactCopy =
      !draft.planStale &&
      draft.sourceStoryboardId === storyboard.id &&
      isDeepStrictEqual(draft.editablePlan, storyboard.content);
    const current = !storyboard.stale || exactCopy;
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
            href={`/projects/${storyboard.projectId}/idea`}
          >
            Back to idea
          </a>
        }
      >
        <section className="content-state studio-page">
          <h1>{storyboard.title}</h1>
          <p>{storyboard.content.learningObjective}</p>
          <p>
            Estimated narration{" "}
            {Math.round(storyboard.estimatedDurationSeconds)} seconds
          </p>
          {!current && <p>This storyboard uses an earlier draft.</p>}
          {storyboard.changeSummary && <p>{storyboard.changeSummary}</p>}
          {compare && (
            <details className="studio-card version-panel">
              <summary>Compare with previous version</summary>
              <p>
                <a href={`/storyboards/${compare.id}`}>Open previous version</a>
              </p>
              {compare.title !== storyboard.title && (
                <p>Previous title · {compare.title}</p>
              )}
              {compare.content.learningObjective !==
                storyboard.content.learningObjective && (
                <p>Previous objective · {compare.content.learningObjective}</p>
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
          <ApplyStoryboard
            projectId={storyboard.projectId}
            ownerId={ownerId}
            storyboardId={storyboard.id}
            contentHash={storyboard.contentHash}
            revision={draft.revision}
            hasWorkingCopy={Boolean(draft.editablePlan)}
            restore={!current}
          />
          <ol className="storyboard-scenes">
            {storyboard.content.scenes.map((scene) => (
              <li key={scene.id}>
                <h2>{scene.title}</h2>
                {scene.kicker && <p>{scene.kicker}</p>}
                <ScenePreview visual={scene.visual} />
                <p className="storyboard-narration">{scene.narration}</p>
              </li>
            ))}
          </ol>
          <div className="studio-columns">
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
            <StoryboardApproval
              owner={owner}
              enabled={current}
              approved={storyboard.state === "approved"}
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
              renderingEnabled={process.env.VIDEO_RENDER_MODE === "local"}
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
          </div>
        </section>
      </SiteShell>
    );
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) notFound();
    throw error;
  }
}
