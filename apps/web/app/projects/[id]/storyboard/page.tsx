import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ProjectNavigation } from "@/components/project-navigation";
import { SiteShell } from "@/components/site-shell";
import { StoryboardEditor } from "@/components/storyboard-editor";
import { getWebAuth, readAdmittedSession } from "@/src/auth/runtime";
import { HttpError } from "@/src/http";
import { projectId } from "@/src/projects/contracts";
import { getIdeaDraft, getProject } from "@/src/projects/repository";
import { ensureStoryboardEditorSchema } from "@/src/storyboards/editor-migration";
import {
  findStoryboardForRevision,
  getStoryboard,
  storyboardHashes,
} from "@/src/storyboards/repository";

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
  try {
    const [project, draft] = await Promise.all([
      getProject(db, ownerId, id.data),
      getIdeaDraft(db, ownerId, id.data),
    ]);
    const contentHash =
      draft.editablePlan && !draft.planStale
        ? storyboardHashes(draft.editablePlan).contentHash
        : undefined;
    const reviewId = await findStoryboardForRevision(
      db,
      ownerId,
      id.data,
      draft.revision,
      { contentHash },
    );
    if (!draft.editablePlan && reviewId) redirect(`/storyboards/${reviewId}`);
    const source = draft.sourceStoryboardId
      ? await getStoryboard(db, ownerId, draft.sourceStoryboardId)
      : undefined;
    return (
      <SiteShell
        workspace
        fullNavigation
        navigation={
          <a className="navigation-link" href="/dashboard">
            Project library
          </a>
        }
      >
        <section className="content-state studio-page">
          <div className="studio-heading">
            <h1>Edit storyboard</h1>
            <p>{project.title}</p>
            <ProjectNavigation projectId={id.data} current="storyboard" />
          </div>
          <StoryboardEditor
            initial={draft}
            projectId={id.data}
            ownerId={ownerId}
            reviewVersionId={reviewId}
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
