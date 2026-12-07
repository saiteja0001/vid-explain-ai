import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { PreferencesForm } from "@/components/preferences-form";
import { SiteShell } from "@/components/site-shell";
import { readAdmittedSession } from "@/src/auth/runtime";
import { defaultPreferences } from "@/src/preferences/contracts";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const session = await readAdmittedSession(await headers());
  if (session.status !== "active") redirect("/sign-in");
  const timezones = [
    ...new Set([
      "UTC",
      defaultPreferences.timezone,
      ...Intl.supportedValuesOf("timeZone"),
    ]),
  ];
  const { id, email } = session.data.user;
  return (
    <SiteShell
      workspace
      fullNavigation
      current="settings"
      navigation={
        <a className="navigation-link" href="/dashboard">
          Dashboard
        </a>
      }
    >
      <section className="content-state studio-page">
        <div className="studio-heading">
          <h1>Settings</h1>
        </div>
        <PreferencesForm
          key={id}
          ownerId={id}
          email={email}
          timezones={timezones}
        />
        <section className="studio-card">
          <h2>Instagram</h2>
          <p>Manage the Instagram account connected to your workspace.</p>
          <a className="button button-secondary" href="/settings/instagram">
            Instagram connection
          </a>
        </section>
      </section>
    </SiteShell>
  );
}
