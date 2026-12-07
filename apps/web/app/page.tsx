import Link from "next/link";
import { SiteShell } from "@/components/site-shell";
import { siteTitle } from "@/site-title";
import styles from "./landing.module.css";
import { LandingSample } from "./landing-sample";

const workflow = [
  ["Idea", "Choose a topic and who you want to teach."],
  ["Storyboard", "Review the narration and diagrams scene by scene."],
  ["Video", "Preview the rendered explainer with timed captions."],
  ["Publish", "Download the approved video or prepare it for Instagram."],
] as const;

export default function HomePage() {
  return (
    <SiteShell
      navigation={
        <div className={styles.nav}>
          <a className={styles.sectionLink} href="#samples">
            Sample explainers
          </a>
          <a className={styles.sectionLink} href="#workflow">
            How it works
          </a>
          <Link className="navigation-link" href="/sign-in">
            Sign in
          </Link>
        </div>
      }
      footer={
        <footer className={styles.footer}>
          <div className={`container ${styles.footerContent}`}>
            <strong>{siteTitle}</strong>
            <Link href="/sign-in">Sign in with your invite</Link>
          </div>
        </footer>
      }
    >
      <section className={styles.hero} aria-labelledby="landing-title">
        <div className={styles.heroCopy}>
          <span className="pilot-label">Invite-only creator pilot</span>
          <h1 id="landing-title">
            Faceless educational explainers, drawn with editorial clarity.
          </h1>
          <p>
            Turn a technical topic into a 60–90 second vertical video with
            clear diagrams, natural narration, and timed captions.
          </p>
          <div className={styles.heroActions}>
            <Link
              className="navigation-link primary-action"
              href="/sign-in"
            >
              Get started <span aria-hidden="true">→</span>
            </Link>
            <a className="navigation-link" href="#samples">
              Watch a sample
            </a>
          </div>
        </div>

        <figure className={styles.heroFrame}>
          <figcaption>
            <strong>How APIs Work</strong>
          </figcaption>
          <div className={styles.diagram} aria-hidden="true">
            <div className={styles.route}>
              <span>Client</span>
              <span className={styles.requestPath}>
                <i />
              </span>
              <span>Server</span>
            </div>
            <p className={styles.response}>
              <strong>200 OK</strong>
              <code>{'{ "status": "ready" }'}</code>
            </p>
          </div>
          <p className={styles.frameCaption}>
            A request goes out. A response comes back.
          </p>
        </figure>
      </section>

      <section
        className={styles.samples}
        id="samples"
        aria-labelledby="samples-title"
      >
        <h2 id="samples-title">Sample explainers</h2>
        <article
          className={styles.sample}
          aria-labelledby="api-sample-title"
        >
          <div className={styles.sampleCopy}>
            <h3 id="api-sample-title">How APIs Work</h3>
            <p>
              Follow a weather app’s request to see how an API connects a
              client and a server.
            </p>
            <p className={styles.sampleDetails}>
              1 min 4 sec · English audio and captions
            </p>
          </div>
          <LandingSample />
        </article>
      </section>

      <section
        className={styles.workflowSection}
        id="workflow"
        aria-labelledby="workflow-title"
      >
        <h2 id="workflow-title">From idea to explainer</h2>
        <ol className={styles.workflow}>
          {workflow.map(([title, description]) => (
            <li key={title}>
              <h3>{title}</h3>
              <p>{description}</p>
            </li>
          ))}
        </ol>
      </section>
    </SiteShell>
  );
}
