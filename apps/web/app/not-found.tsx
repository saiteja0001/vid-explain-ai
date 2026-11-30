import Link from "next/link";
import { SiteShell } from "@/components/site-shell";

export default function NotFound() {
  return (
    <SiteShell>
      <section className="content-state">
        <h1>Page not found</h1>
        <Link className="navigation-link" href="/">
          Back to home
        </Link>
      </section>
    </SiteShell>
  );
}
