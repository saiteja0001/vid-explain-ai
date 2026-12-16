import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { InstagramConnection } from "@/components/instagram-connection";
import { SiteShell } from "@/components/site-shell";
import { parseAuthOrigin } from "@/src/auth/config";
import { getWebAuth, readAdmittedSession } from "@/src/auth/runtime";
import { instagramConnectionConfig } from "@/src/instagram/config";
import { projectId } from "@/src/projects/contracts";
import { getProject } from "@/src/projects/repository";
import { publishingRequestConfig } from "@/src/publishing/config";

export const metadata = {
  title: "Instagram connection",
  referrer: "no-referrer" as const,
};

const outcomes: Record<string, string> = {
  connected: "Instagram account connected.",
  cancelled: "Instagram authorization was cancelled.",
  session_required: "Sign in and start a new Instagram connection.",
  invalid_state: "This connection attempt expired or changed. Start again.",
  permissions_denied: "Reconnect and grant the required Instagram permissions.",
  ineligible: "Use an Instagram Creator or Business account.",
  multiple_accounts: "Reconnect and select just one Instagram account.",
  account_conflict:
    "This Instagram account is already connected to a VidExplain workspace.",
  provider_error: "Instagram could not complete the connection. Try again.",
  unavailable: "Instagram connection is temporarily unavailable.",
};

export default async function InstagramSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string | string[];
    project?: string | string[];
  }>;
}) {
  const query = await searchParams;
  const parsed = projectId.safeParse(query.project);
  const project = parsed.success ? parsed.data : undefined;
  const authOrigin = parseAuthOrigin(process.env.BETTER_AUTH_URL)?.origin;
  const studioOrigin = authOrigin
    ? publishingRequestConfig(authOrigin)?.studioOrigin
    : undefined;
  if (studioOrigin) {
    const path = project
      ? `/settings/instagram?project=${project}`
      : "/settings/instagram";
    redirect(`${studioOrigin}${path}`);
  }

  const session = await readAdmittedSession(await headers());
  if (session.status !== "active") {
    const signIn = new URLSearchParams({ destination: "instagram" });
    if (project) signIn.set("project", project);
    redirect(`/sign-in?${signIn}`);
  }
  const { db, config } = await getWebAuth();
  const ownedProject = project
    ? await getProject(db, session.data.user.id, project).catch(() => null)
    : null;
  const notice =
    typeof query.status === "string" && Object.hasOwn(outcomes, query.status)
      ? outcomes[query.status]
      : "";
  return (
    <SiteShell
      workspace
      fullNavigation
      current="settings"
      navigation={
        <a className="navigation-link" href="/settings">
          Settings
        </a>
      }
    >
      <section className="content-state studio-page">
        <div className="studio-heading">
          <h1>Instagram connection</h1>
        </div>
        <InstagramConnection
          ownerId={session.data.user.id}
          configured={Boolean(instagramConnectionConfig(config.origin))}
          initialNotice={notice}
          returnProjectId={ownedProject?._id}
        />
      </section>
    </SiteShell>
  );
}
