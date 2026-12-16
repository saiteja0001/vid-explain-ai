import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { MediaLibrary } from "@/components/media-library";
import { ProjectNavigation } from "@/components/project-navigation";
import { SiteShell } from "@/components/site-shell";
import { getWebAuth, readAdmittedSession } from "@/src/auth/runtime";
import { HttpError } from "@/src/http";
import { projectId } from "@/src/projects/contracts";
import { getProject } from "@/src/projects/repository";

export const metadata = { title: "Project media", referrer: "no-referrer" };

export default async function MediaPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await readAdmittedSession(await headers());
  if (session.status !== "active") redirect("/sign-in");
  const id = projectId.safeParse((await params).id);
  if (!id.success) notFound();
  const { db } = await getWebAuth();
  const ownerId = session.data.user.id;
  try {
    const project = await getProject(db, ownerId, id.data);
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
            <h1>Project media</h1>
            <p>{project.title}</p>
            <ProjectNavigation projectId={id.data} current="media" />
          </div>
          <MediaLibrary key={id.data} projectId={id.data} ownerId={ownerId} />
        </section>
      </SiteShell>
    );
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) notFound();
    throw error;
  }
}
