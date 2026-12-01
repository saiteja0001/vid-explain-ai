import type { Metadata } from "next";
import Link from "next/link";
import { SignInForm } from "@/components/sign-in-form";
import { SiteShell } from "@/components/site-shell";

export const metadata: Metadata = { title: "Sign in" };

export default function SignInPage() {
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
        <SignInForm />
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
