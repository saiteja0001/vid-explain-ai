import Link from "next/link";
import type { ReactNode } from "react";
import { siteTitle } from "@/site-title";

export function SiteShell({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="site-header">
        <div className="container header-content">
          <Link className="wordmark" href="/">
            {siteTitle}
          </Link>
          <nav aria-label="Main">
            <Link className="navigation-link" href="/sign-in">
              Sign in
            </Link>
          </nav>
        </div>
      </header>
      <main className="container" id="main">{children}</main>
    </>
  );
}
