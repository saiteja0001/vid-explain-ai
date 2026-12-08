import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { InstagramConnection } from "@/components/instagram-connection";
import { SiteShell } from "@/components/site-shell";
import { getWebAuth, readAdmittedSession } from "@/src/auth/runtime";
import { instagramConfig } from "@/src/instagram/config";
import { projectId } from "@/src/projects/contracts";
import { getProject } from "@/src/projects/repository";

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
  const session = await readAdmittedSession(await headers());
  if (session.status !== "active") redirect("/sign-in");
  const { db, config } = await getWebAuth();
  const query = await searchParams;
  const parsed = projectId.safeParse(query.project);
  const ownedProject = parsed.success
    ? await getProject(db, session.data.user.id, parsed.data).catch(() => null)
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
          configured={Boolean(instagramConfig(config.origin))}
          initialNotice={notice}
          returnProjectId={ownedProject?._id}
        />
      </section>
    </SiteShell>
  );
}
