"use client";

import { useRef, useState } from "react";
import styles from "./landing.module.css";

const videoUrl = "/samples/how-apis-work.mp4";

export function LandingSample() {
  const video = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);

  function playSample() {
    const player = video.current;
    if (!player || started) return;
    setStarted(true);
    player.src = videoUrl;
    player.focus();
    void player.play().catch(() => {
      if (player.error) setFailed(true);
    });
  }

  return (
    <div className={styles.sampleMedia}>
      <div className={styles.player}>
        <video
          ref={video}
          aria-labelledby="api-sample-title"
          tabIndex={started ? 0 : -1}
          controls={started}
          poster="/samples/how-apis-work.jpg"
          preload="none"
          playsInline
          width={540}
          height={960}
          onError={() => setFailed(true)}
        >
          <track
            src="/samples/how-apis-work.en.vtt"
            kind="captions"
            srcLang="en"
            label="English"
          />
        </video>
        {!started && (
          <button
            className={styles.playButton}
            type="button"
            onClick={playSample}
          >
            <span className={styles.playIcon} aria-hidden="true" />
            Play sample
          </button>
        )}
      </div>
      {failed && (
        <p role="status">
          The sample couldn’t load. <a href={videoUrl}>Open the MP4</a>.
        </p>
      )}
      <noscript>
        <p>
          <a href={videoUrl}>Open the sample video</a>
        </p>
      </noscript>
    </div>
  );
}
