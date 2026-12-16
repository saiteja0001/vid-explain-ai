import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { IdeaEditor } from "@/components/idea-editor";
import { ProjectNavigation } from "@/components/project-navigation";
import { SiteShell } from "@/components/site-shell";
import { getWebAuth, readAdmittedSession } from "@/src/auth/runtime";
import { HttpError } from "@/src/http";
import { projectId } from "@/src/projects/contracts";
import { ensureIdeaDraftSchema } from "@/src/projects/migration";
import { voicePreset } from "@/src/projects/providers";
import { getIdeaDraft, getProject } from "@/src/projects/repository";
import { findStoryboardForRevision } from "@/src/storyboards/repository";

export const metadata = { title: "Idea" };

export default async function IdeaPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await readAdmittedSession(await headers());
  if (session.status !== "active") redirect("/sign-in");
  const id = projectId.safeParse((await params).id);
  if (!id.success) notFound();

  const { db } = await getWebAuth();
  await ensureIdeaDraftSchema(db);
  const owner = session.data.user.id;
  try {
    const [project, draft] = await Promise.all([
      getProject(db, owner, id.data),
      getIdeaDraft(db, owner, id.data),
    ]);
    const availableStoryboardId =
      draft.editablePlan && !draft.planStale
        ? null
        : await findStoryboardForRevision(db, owner, id.data, draft.revision);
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
            <h1>{project.title}</h1>
            <ProjectNavigation projectId={id.data} current="idea" />
          </div>
          <IdeaEditor
            key={id.data}
            initial={draft}
            availableStoryboardId={availableStoryboardId}
            projectId={id.data}
            ownerId={owner}
            voice={voicePreset}
          />
        </section>
      </SiteShell>
    );
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) notFound();
    throw error;
  }
}
