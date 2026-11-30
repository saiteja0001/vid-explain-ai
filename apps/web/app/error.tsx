"use client";

import { SiteShell } from "@/components/site-shell";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <SiteShell>
      <section className="content-state">
        <h1>Something went wrong</h1>
        <p>The page could not load.</p>
        <button className="navigation-link" type="button" onClick={reset}>
          Try again
        </button>
      </section>
    </SiteShell>
  );
}
