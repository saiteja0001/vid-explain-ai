import Link from "next/link";
import { SiteShell } from "@/components/site-shell";

const steps = ["Idea", "Storyboard", "Video", "Publish"];

export default function HomePage() {
  return (
    <SiteShell>
      <section className="intro landing-hero">
        <div className="landing-copy">
          <span className="pilot-label">Invite-only creator pilot</span>
          <h1>
            Faceless educational explainers, drawn with editorial clarity.
          </h1>
          <p>
            Turn a topic into a 60–90 second video with clear diagrams,
            narration, and timed captions.
          </p>
          <Link className="navigation-link primary-action" href="/sign-in">
            Get started <span aria-hidden="true">→</span>
          </Link>
        </div>
        <figure
          className="landing-frame"
          aria-label="Illustration of an API explainer frame"
        >
          <figcaption>
            <strong>How APIs work</strong>
            <span className="studio-metric">Schematic</span>
          </figcaption>
          <div className="landing-diagram">
            <div>
              <span>Client</span>
              <b aria-hidden="true">→</b>
              <span className="diagram-destination">Server</span>
            </div>
            <code>200 OK · JSON</code>
          </div>
          <p>
            “Think of an API as a <strong>waiter</strong>…”
          </p>
        </figure>
      </section>
      <section className="landing-workflow" aria-label="How it works">
        <h2>From idea to explainer</h2>
        <ol className="workflow" aria-label="Creator workflow">
          {steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </section>
    </SiteShell>
  );
}
