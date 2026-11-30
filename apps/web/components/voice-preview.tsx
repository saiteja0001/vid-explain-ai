"use client";

import { useEffect, useState } from "react";

export function VoicePreview({ path, label }: { path: string; label: string }) {
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );

  async function load() {
    if (loading) return;
    setLoading(true);
    setError(false);
    try {
      const response = await fetch(path, {
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok || response.headers.get("Content-Type") !== "audio/mpeg")
        throw new Error("Voice preview unavailable.");
      setUrl(URL.createObjectURL(await response.blob()));
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      {url ? (
        // The provider sample demonstrates the preset's sound and contains no project narration.
        // biome-ignore lint/a11y/useMediaCaption: This voice sample has no caption track.
        <audio
          controls
          src={url}
          aria-label={label}
          onError={() => {
            setUrl("");
            setError(true);
          }}
        />
      ) : (
        <button
          className="navigation-link"
          type="button"
          onClick={load}
          disabled={loading}
        >
          {loading ? "Loading preview…" : "Load Daniel voice preview"}
        </button>
      )}
      {error && <p role="alert">The Daniel voice preview is unavailable.</p>}
    </>
  );
}
