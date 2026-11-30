import type { Metadata } from "next";
import { SiteShell } from "@/components/site-shell";

export const metadata: Metadata = { title: "Sign in" };

export default function SignInPage() {
  return (
    <SiteShell>
      <section className="content-state">
        <h1>Sign in</h1>
        <p>The studio is invite-only. Sign-in is pending account setup.</p>
      </section>
    </SiteShell>
  );
}
