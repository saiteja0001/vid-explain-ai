import Link from "next/link";
import type { ReactNode } from "react";
import { siteTitle } from "@/site-title";

export function SiteShell({
  children,
  navigation,
  fullNavigation,
  workspace,
  current,
  footer,
}: {
  children: ReactNode;
  navigation?: ReactNode;
  fullNavigation?: boolean;
  workspace?: boolean;
  current?: "dashboard" | "settings";
  footer?: ReactNode;
}) {
  const brand = (
    <>
      <span className="brand-mark" aria-hidden="true" />
      {siteTitle}
    </>
  );
  return (
    <div className={workspace ? "workspace-shell" : "public-shell"}>
      {workspace && (
        <aside className="workspace-rail">
          <a className="wordmark" href="/">
            {brand}
          </a>
          <nav aria-label="Workspace">
            <a
              className="rail-link"
              href="/dashboard"
              aria-current={current === "dashboard" ? "page" : undefined}
            >
              Dashboard
            </a>
            <a
              className="rail-link"
              href="/settings"
              aria-current={current === "settings" ? "page" : undefined}
            >
              Settings
            </a>
          </nav>
        </aside>
      )}
      <header className="site-header">
        <div className="container header-content">
          {fullNavigation ? (
            <a className="wordmark" href="/">
              {brand}
            </a>
          ) : (
            <Link className="wordmark" href="/">
              {brand}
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
      {footer}
    </div>
  );
}
