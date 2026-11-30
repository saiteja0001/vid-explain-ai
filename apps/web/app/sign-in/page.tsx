import type { Metadata } from "next";
import { SignInForm } from "@/components/sign-in-form";
import { SiteShell } from "@/components/site-shell";

export const metadata: Metadata = { title: "Sign in" };

export default function SignInPage() {
  return (
    <SiteShell>
      <section className="content-state">
        <h1>Sign in</h1>
        <p>Use your approved account to sign in.</p>
        <SignInForm />
        <p>For access or a password recovery link, contact your studio operator.</p>
      </section>
    </SiteShell>
  );
}
