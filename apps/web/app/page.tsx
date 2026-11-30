import { SiteShell } from "@/components/site-shell";

const steps = ["Idea", "Storyboard", "Video", "Publish"];

export default function HomePage() {
  return (
    <SiteShell>
      <section className="intro">
        <h1>
          Your idea. <span>Ready to play.</span>
        </h1>
        <p>Turn a topic into a short explainer with motion graphics, narration, and captions.</p>
        <ol className="workflow" aria-label="Creator workflow">
          {steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </section>
    </SiteShell>
  );
}
