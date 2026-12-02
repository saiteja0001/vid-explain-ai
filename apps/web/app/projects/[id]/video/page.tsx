import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { SiteShell } from "@/components/site-shell";
import { VideoReview } from "@/components/video-review";
import { getWebAuth, readAdmittedSession } from "@/src/auth/runtime";
import { HttpError } from "@/src/http";
import { projectId } from "@/src/projects/contracts";
import { ensureVideoSchema } from "@/src/videos/migration";
import { listVideos, readVideo } from "@/src/videos/repository";

export const metadata = { title: "Preview & Review", referrer: "no-referrer" };

export default async function VideoReviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const auth = await readAdmittedSession(await headers());
  if (auth.status !== "active") redirect("/sign-in");
  const id = projectId.safeParse((await params).id);
  if (!id.success) notFound();
  const { db } = await getWebAuth();
  const ownerId = auth.data.user.id;
  try {
    await ensureVideoSchema(db);
    const initial = await listVideos(db, { ownerId, projectId: id.data });
    const selectedId = initial.project.selectedVideoId;
    const selected = selectedId
      ? (initial.data.find((video) => video.id === selectedId) ??
        (await readVideo(db, ownerId, selectedId).catch((error) => {
          if (error instanceof HttpError && error.status === 404) return null;
          throw error;
        })))
      : null;
    const current =
      (selected?.projectId === id.data ? selected : null) ??
      initial.data[0] ??
      null;
    return (
      <SiteShell
        workspace
        fullNavigation
        navigation={
          <a
            className="navigation-link"
            href={
              current
                ? `/storyboards/${current.storyboardId}`
                : `/projects/${id.data}/storyboard`
            }
          >
            Back to storyboard
          </a>
        }
      >
        <section className="content-state studio-page">
          <div className="studio-heading">
            <h1>Preview &amp; Review</h1>
            <p>{initial.project.title}</p>
          </div>
          <VideoReview initial={initial} current={current} ownerId={ownerId} />
        </section>
      </SiteShell>
    );
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) notFound();
    throw error;
  }
}
