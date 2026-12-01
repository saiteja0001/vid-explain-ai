import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ApplyStoryboard } from "@/components/apply-storyboard";
import { ScenePreview } from "@/components/scene-preview";
import { SiteShell } from "@/components/site-shell";
import { getWebAuth, readAdmittedSession } from "@/src/auth/runtime";
import { HttpError } from "@/src/http";
import { getIdeaDraft } from "@/src/projects/repository";
import { ensureStoryboardSchema } from "@/src/storyboards/migration";
import { getStoryboard, storyboardId } from "@/src/storyboards/repository";

export const metadata = { title: "Storyboard" };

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
  await ensureStoryboardSchema(db);
  try {
    const ownerId = session.data.user.id;
    const storyboard = await getStoryboard(db, ownerId, id.data);
    const draft = await getIdeaDraft(db, ownerId, storyboard.projectId);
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
          {storyboard.stale && <p>This storyboard uses an earlier draft.</p>}
          <ApplyStoryboard
            projectId={storyboard.projectId}
            ownerId={ownerId}
            storyboardId={storyboard.id}
            contentHash={storyboard.contentHash}
            revision={draft.revision}
            hasWorkingCopy={Boolean(draft.editablePlan)}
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
        </section>
      </SiteShell>
    );
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) notFound();
    throw error;
  }
}
