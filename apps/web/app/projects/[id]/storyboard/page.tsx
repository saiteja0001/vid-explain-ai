import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { SiteShell } from "@/components/site-shell";
import { StoryboardEditor } from "@/components/storyboard-editor";
import { getWebAuth, readAdmittedSession } from "@/src/auth/runtime";
import { HttpError } from "@/src/http";
import { projectId } from "@/src/projects/contracts";
import { getIdeaDraft, getProject } from "@/src/projects/repository";
import { ensureStoryboardEditorSchema } from "@/src/storyboards/editor-migration";
import { getStoryboard } from "@/src/storyboards/repository";

export const metadata = { title: "Storyboard editor" };

export default async function StoryboardEditorPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await readAdmittedSession(await headers());
  if (session.status !== "active") redirect("/sign-in");
  const id = projectId.safeParse((await params).id);
  if (!id.success) notFound();
  const { db } = await getWebAuth();
  await ensureStoryboardEditorSchema(db);
  const ownerId = session.data.user.id;
  const idea = `/projects/${id.data}/idea`;
  try {
    const [project, draft] = await Promise.all([
      getProject(db, ownerId, id.data),
      getIdeaDraft(db, ownerId, id.data),
    ]);
    const source = draft.sourceStoryboardId
      ? await getStoryboard(db, ownerId, draft.sourceStoryboardId)
      : undefined;
    return (
      <SiteShell
        workspace
        fullNavigation
        navigation={
          <a className="navigation-link" href={idea}>
            Back to idea
          </a>
        }
      >
        <section className="content-state studio-page">
          <div className="studio-heading">
            <h1>{project.title}</h1>
            <nav aria-label="Project workflow" className="project-steps">
              <a href={idea}>Idea</a>
              <span aria-current="step">Storyboard</span>
              {(project.latestReadyVideoId ||
                process.env.VIDEO_RENDER_MODE === "local") && (
                <a href={`/projects/${id.data}/video`}>Video</a>
              )}
              <a href={`/projects/${id.data}/media`}>Media</a>
            </nav>
          </div>
          <StoryboardEditor
            initial={draft}
            projectId={id.data}
            ownerId={ownerId}
            source={
              source
                ? {
                    id: source.id,
                    contentHash: source.contentHash,
                    content: source.content,
                  }
                : undefined
            }
          />
        </section>
      </SiteShell>
    );
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) notFound();
    throw error;
  }
}
