import type { Metadata } from "next";
import Link from "next/link";
import { PasswordRecoveryForm } from "@/components/password-recovery-form";
import { SiteShell } from "@/components/site-shell";

export const metadata: Metadata = {
  title: "Reset password",
  referrer: "no-referrer",
};

export default function ResetPasswordPage() {
  return (
    <SiteShell
      navigation={
        <Link className="navigation-link" href="/sign-in">
          Back to sign in
        </Link>
      }
    >
      <section className="content-state auth-card">
        <h1>Reset password</h1>
        <PasswordRecoveryForm />
      </section>
    </SiteShell>
  );
}
