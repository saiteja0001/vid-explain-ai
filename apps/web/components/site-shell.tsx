import Link from "next/link";
import type { ReactNode } from "react";
import { siteTitle } from "@/site-title";

export function SiteShell({
  children,
  navigation,
  fullNavigation,
}: {
  children: ReactNode;
  navigation?: ReactNode;
  fullNavigation?: boolean;
}) {
  return (
    <>
      <header className="site-header">
        <div className="container header-content">
          {fullNavigation ? (
            <a className="wordmark" href="/">
              {siteTitle}
            </a>
          ) : (
            <Link className="wordmark" href="/">
              {siteTitle}
            </Link>
          )}
          <nav aria-label="Main">
            {navigation ?? (
              <Link className="navigation-link" href="/sign-in">
                Sign in
              </Link>
            )}
          </nav>
        </div>
      </header>
      <main className="container" id="main">
        {children}
      </main>
    </>
  );
}
