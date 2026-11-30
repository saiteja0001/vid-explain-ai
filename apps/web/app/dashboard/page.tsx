import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { SignOutButton } from "@/components/sign-out-button";
import { ProjectLibrary } from "@/components/project-library";
import { SiteShell } from "@/components/site-shell";
import { readAdmittedSession } from "@/src/auth/runtime";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  const session = await readAdmittedSession(await headers());
  if (session.status !== "active") redirect("/sign-in");

  return (
    <SiteShell navigation={<SignOutButton />}>
      <section className="content-state">
        <h1>Dashboard</h1>
        <p>Signed in as {session.data.user.email}.</p>
        <ProjectLibrary
          key={session.data.user.id}
          ownerId={session.data.user.id}
        />
      </section>
    </SiteShell>
  );
}
