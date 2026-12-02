import { spawn } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { maxMediaBytes } from "../media/protocol.ts";
import type { Render } from "./worker.ts";

export function localRender(browserExecutable?: string): Render {
  return async (scenes, config, signal) => {
    signal.throwIfAborted();
    const directory = await mkdtemp(join(tmpdir(), "videxplain-render-"));
    try {
      const audioDir = join(directory, "audio");
      await mkdir(audioDir);
      const timeline = await Promise.all(
        scenes.map(async ({ bytes, ...scene }) => {
          if (!/^scene-[0-9]\.mp3$/.test(scene.audio))
            throw new Error("Unexpected render audio filename.");
          await writeFile(join(audioDir, scene.audio), bytes);
          return scene;
        }),
      );
      await writeFile(
        join(directory, "timeline.json"),
        JSON.stringify({
          scenes: timeline,
          rendererVersion: config.rendererVersion,
        }),
      );
      signal.throwIfAborted();
      const env: NodeJS.ProcessEnv = { NODE_ENV: "production" };
      for (const name of [
        "PATH",
        "SystemRoot",
        "TEMP",
        "TMP",
        "TMPDIR",
        "USERPROFILE",
        "LOCALAPPDATA",
        "HOME",
        "ComSpec",
      ])
        if (process.env[name]) env[name] = process.env[name];
      const entry = fileURLToPath(
        new URL("../../scripts/render-child.ts", import.meta.url),
      );
      const child = spawn(
        process.execPath,
        [entry, directory, ...(browserExecutable ? [browserExecutable] : [])],
        {
          windowsHide: true,
          env,
          stdio: ["pipe", "ignore", "ignore"],
        },
      );
      child.stdin.on("error", () => {});
      let force: ReturnType<typeof setTimeout> | undefined;
      const stop = () => {
        child.stdin.end();
        force = setTimeout(() => child.kill(), 10_000).unref();
      };
      signal.addEventListener("abort", stop, { once: true });
      if (signal.aborted) stop();
      try {
        await new Promise<void>((resolve, reject) => {
          child.once("error", reject);
          child.once("close", (code) =>
            code === 0
              ? resolve()
              : reject(new Error("Local rendering failed.")),
          );
        });
      } finally {
        signal.removeEventListener("abort", stop);
        clearTimeout(force);
      }
      signal.throwIfAborted();
      const path = join(directory, "output.mp4");
      const { size } = await stat(path);
      if (size < 1 || size > maxMediaBytes)
        throw new Error("Rendered MP4 exceeds output limits.");
      const result = JSON.parse(
        await readFile(join(directory, "result.json"), "utf8"),
      );
      if (!Number.isFinite(result.durationSeconds))
        throw new Error("Render duration is missing.");
      return {
        video: await readFile(path),
        durationSeconds: result.durationSeconds as number,
      };
    } finally {
      await rm(directory, {
        recursive: true,
        force: true,
        maxRetries: 3,
      }).catch(() => {});
    }
  };
}
