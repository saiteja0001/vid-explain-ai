import type { Metadata } from "next";
import Link from "next/link";
import { SignInForm } from "@/components/sign-in-form";
import { SiteShell } from "@/components/site-shell";
import { projectId } from "@/src/projects/contracts";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{
    destination?: string | string[];
    project?: string | string[];
  }>;
}) {
  const query = await searchParams;
  let destination = "/dashboard";
  if (query.destination === "instagram") {
    const project = projectId.safeParse(query.project);
    destination = project.success
      ? `/settings/instagram?project=${project.data}`
      : "/settings/instagram";
  }
  return (
    <SiteShell
      navigation={
        <Link className="navigation-link" href="/">
          Back to overview
        </Link>
      }
    >
      <section className="content-state auth-card">
        <span className="pilot-label">Invite-only pilot</span>
        <h1>Sign in to videxplain ai</h1>
        <p>Use your approved account to sign in.</p>
        <SignInForm destination={destination} />
        <div className="auth-help">
          <h2>Access and password recovery</h2>
          <p>
            For an invite or password recovery link, contact your studio
            operator.
          </p>
        </div>
      </section>
    </SiteShell>
  );
}
