import type { Plan } from "@/src/storyboards/contracts";

type Visual = Plan["scenes"][number]["visual"];

export function ScenePreview({ visual }: { visual: Visual }) {
  return (
    <figure className="scene-preview" aria-label="Visual schematic">
      <div className="scene-stage">
        {visual.component === "flow" ? (
          <div className="flow-schematic">
            <ul>
              {visual.data.steps.map(({ id, label }) => (
                <li key={id}>{label || "Empty label"}</li>
              ))}
            </ul>
            <ul className="flow-edges">
              {visual.data.edges.map(({ id, from, to }) => (
                <li key={id}>
                  {visual.data.steps.find((step) => step.id === from)?.label ||
                    from}
                  {" → "}
                  {visual.data.steps.find((step) => step.id === to)?.label ||
                    to}
                </li>
              ))}
            </ul>
          </div>
        ) : visual.component === "comparison" ? (
          <div className="comparison-schematic">
            {[visual.data.left, visual.data.right].map(
              ({ heading, points }, index) => (
                <section key={index ? "right" : "left"}>
                  <strong>{heading || "Empty heading"}</strong>
                  <ul>
                    {points.map((point, index) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: The visual uses fixed text slots.
                      <li key={`point-${index + 1}`}>
                        {point || "Empty point"}
                      </li>
                    ))}
                  </ul>
                </section>
              ),
            )}
          </div>
        ) : (
          <div className="label-schematic">
            {visual.data.labels.map((label, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: The visual uses fixed text slots.
              <span key={`label-${index + 1}`}>{label || "Empty label"}</span>
            ))}
          </div>
        )}
      </div>
      <figcaption>Schematic preview · {visual.component}</figcaption>
    </figure>
  );
}
