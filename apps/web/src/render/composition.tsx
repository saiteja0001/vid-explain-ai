import "@fontsource-variable/dm-sans";
import "@fontsource-variable/jetbrains-mono";
import type { CSSProperties } from "react";
import {
  AbsoluteFill,
  Composition,
  Html5Audio,
  registerRoot,
  Sequence,
  staticFile,
  useCurrentFrame,
} from "remotion";
import { renderSettings } from "./config.ts";
import type { RenderConfig } from "./config.ts";
import { fitCaption } from "./caption-layout.ts";
import { revealOpacity } from "./motion.ts";
import type { TimedScene } from "./timing.ts";

type CompositionScene = Omit<TimedScene, "captions"> & {
  captions: (TimedScene["captions"][number] & {
    layout?: ReturnType<typeof fitCaption>;
  })[];
};
export type VideoCompositionProps = {
  scenes: CompositionScene[];
  rendererVersion: RenderConfig["rendererVersion"];
};
const ink = "#143331";
const teal = "#14635e";
const card: CSSProperties = {
  padding: "26px 32px",
  border: "3px solid #606d5c",
  background: "#fffcf3",
  borderRadius: 26,
  overflowWrap: "anywhere",
};

function Scene({ scene }: { scene: CompositionScene }) {
  const frame = useCurrentFrame();
  const caption = scene.captions.find(
    ({ start, end }) => frame >= start && frame < end,
  );
  function treatment(targetId: string): CSSProperties {
    const reveal = scene.events.find(
      ({ targetId: id, action }) => id === targetId && action === "reveal",
    );
    const active = scene.events.some(
      (event) =>
        event.targetId === targetId &&
        event.action !== "reveal" &&
        frame >= event.start &&
        frame < event.end,
    );
    return {
      ...card,
      opacity: reveal ? revealOpacity(frame, reveal) : 1,
      background: active ? teal : card.background,
      color: active ? "white" : ink,
    };
  }
  const visual = scene.visual;
  return (
    <AbsoluteFill
      style={{
        background: "#fff8e9",
        color: ink,
        fontFamily: "DM Sans Variable, sans-serif",
        padding: "175px 94px 270px",
        justifyContent: "center",
      }}
    >
      <Html5Audio src={staticFile(scene.audio)} />
      {scene.kicker && (
        <div
          style={{
            fontFamily: "JetBrains Mono Variable, monospace",
            color: teal,
            fontSize: 27,
            marginBottom: 30,
          }}
        >
          {scene.kicker}
        </div>
      )}
      <div
        style={{
          fontSize: 83,
          lineHeight: 1.06,
          fontWeight: 800,
          overflowWrap: "anywhere",
        }}
      >
        {scene.title}
      </div>
      <div
        style={{
          display: "grid",
          gap: 16,
          marginTop: 54,
          fontSize: 42,
          lineHeight: 1.13,
          fontWeight: 670,
        }}
      >
        {visual.component === "flow" ? (
          <>
            {visual.data.steps.map((step) => (
              <div key={step.id} style={treatment(step.id)}>
                {step.label}
              </div>
            ))}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: 12,
                fontSize: 25,
              }}
            >
              {visual.data.edges.map((edge) => (
                <div
                  key={edge.id}
                  style={{ ...treatment(edge.id), padding: "12px 16px" }}
                >
                  {
                    visual.data.steps.find((step) => step.id === edge.from)
                      ?.label
                  }{" "}
                  →{" "}
                  {visual.data.steps.find((step) => step.id === edge.to)?.label}
                </div>
              ))}
            </div>
          </>
        ) : visual.component === "comparison" ? (
          <div
            style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}
          >
            {(["left", "right"] as const).map((side) => (
              <div key={side} style={treatment(side)}>
                <strong>{visual.data[side].heading}</strong>
                <ul style={{ fontSize: 34, paddingLeft: 36 }}>
                  {visual.data[side].points.map((point, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: The approved comparison uses ordered slots.
                    <li key={index}>{point}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          visual.data.labels.map((label, index) => {
            const target = `label-${index + 1}`;
            return (
              <div key={target} style={treatment(target)}>
                {label}
              </div>
            );
          })
        )}
      </div>
      {caption && (
        <div
          style={{
            position: "absolute",
            bottom: 220,
            left: 108,
            right: 108,
            textAlign: "center",
            padding: "20px 28px",
            borderRadius: 20,
            background: ink,
            color: "white",
            fontSize: caption.layout?.size ?? 43,
            lineHeight: 1.18,
            fontWeight: 650,
            overflowWrap: "anywhere",
          }}
        >
          {caption.layout
            ? caption.layout.lines.map((line, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: Line slots are fixed for this cue.
                <div key={index} style={{ whiteSpace: "pre" }}>
                  {line.trimEnd()}
                </div>
              ))
            : caption.text}
        </div>
      )}
    </AbsoluteFill>
  );
}

function Explainer({ scenes }: VideoCompositionProps) {
  let from = 0;
  return (
    <>
      {scenes.map((scene) => {
        const start = from;
        from += scene.frames;
        return (
          <Sequence key={scene.id} from={start} durationInFrames={scene.frames}>
            <Scene scene={scene} />
          </Sequence>
        );
      })}
    </>
  );
}

async function captionLayouts(props: VideoCompositionProps) {
  if (props.rendererVersion !== "plan-v2-2") return props;
  const text = props.scenes
    .flatMap((scene) => scene.captions.map((caption) => caption.text))
    .join("");
  if (!text) return props;
  await document.fonts.load('650 40px "DM Sans Variable"', text);
  const canvas = document.createElement("canvas").getContext("2d");
  if (!canvas) throw new Error("Caption measurement is unavailable.");
  return {
    ...props,
    scenes: props.scenes.map((scene) => ({
      ...scene,
      captions: scene.captions.map((caption) => ({
        ...caption,
        layout: fitCaption(
          caption.text,
          (line, size) => {
            canvas.font = `650 ${size}px "DM Sans Variable"`;
            return canvas.measureText(line).width;
          },
          renderSettings.width - 216 - 56,
        ),
      })),
    })),
  };
}

function Root() {
  return (
    <Composition
      id="Explainer"
      component={Explainer}
      durationInFrames={1}
      fps={renderSettings.fps}
      width={renderSettings.width}
      height={renderSettings.height}
      defaultProps={
        {
          scenes: [],
          rendererVersion: renderSettings.rendererVersion,
        } as VideoCompositionProps
      }
      calculateMetadata={async ({ props }) => ({
        props: await captionLayouts(props),
        durationInFrames: Math.max(
          1,
          props.scenes.reduce((sum, scene) => sum + scene.frames, 0),
        ),
      })}
    />
  );
}
registerRoot(Root);
