import type { Metadata } from "next";
import { PasswordRecoveryForm } from "@/components/password-recovery-form";
import { SiteShell } from "@/components/site-shell";

export const metadata: Metadata = {
  title: "Reset password",
  referrer: "no-referrer",
};

export default function ResetPasswordPage() {
  return (
    <SiteShell>
      <section className="content-state">
        <h1>Reset password</h1>
        <PasswordRecoveryForm />
      </section>
    </SiteShell>
  );
}
