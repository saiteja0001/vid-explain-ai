import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { SiteShell } from "@/components/site-shell";
import { VideoReview } from "@/components/video-review";
import { getWebAuth, readAdmittedSession } from "@/src/auth/runtime";
import { HttpError } from "@/src/http";
import { projectId } from "@/src/projects/contracts";
import { publishingRequestConfig } from "@/src/publishing/config";
import { intentId } from "@/src/publishing/contracts";
import { videoIdPattern } from "@/src/videos/contracts";
import { ensureVideoSchema } from "@/src/videos/migration";
import { listVideos, readVideo } from "@/src/videos/repository";

export const metadata = { title: "Preview & Review", referrer: "no-referrer" };

export default async function VideoReviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ version?: string | string[]; publication?: string | string[] }>;
}) {
  const auth = await readAdmittedSession(await headers());
  if (auth.status !== "active") redirect("/sign-in");
  const id = projectId.safeParse((await params).id);
  if (!id.success) notFound();
  const { version, publication } = await searchParams;
  const focusedPublication = intentId.safeParse(publication).data;
  if (
    version !== undefined &&
    (typeof version !== "string" || !videoIdPattern.test(version))
  )
    notFound();
  const { db, config } = await getWebAuth();
  const ownerId = auth.data.user.id;
  const publishing = publishingRequestConfig(config.origin);
  try {
    await ensureVideoSchema(db);
    const initial = await listVideos(db, { ownerId, projectId: id.data });
    const currentId = version ?? initial.project.selectedVideoId;
    const requested = currentId
      ? (initial.data.find((video) => video.id === currentId) ??
        (await readVideo(db, ownerId, currentId).catch((error) => {
          if (error instanceof HttpError && error.status === 404) return null;
          throw error;
        })))
      : null;
    if (version && requested?.projectId !== id.data) notFound();
    const current =
      (requested?.projectId === id.data ? requested : null) ??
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
          <VideoReview
            initial={initial}
            current={current}
            ownerId={ownerId}
            revisionEnabled={process.env.VIDEO_RENDER_MODE === "local"}
            publishingEnabled={Boolean(publishing)}
            instagramSettingsUrl={`${publishing?.studioOrigin ?? ""}/settings/instagram?project=${id.data}`}
            focusedPublication={focusedPublication}
          />
        </section>
      </SiteShell>
    );
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) notFound();
    throw error;
  }
}
