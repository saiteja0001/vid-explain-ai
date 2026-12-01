"use client";

import { useCallback, useEffect, useState } from "react";
import {
  type AssetKind,
  type AssetState,
  assetCanUse,
  type GrantPurpose,
} from "@/src/media/protocol";
import { jsonCommand, projectApi, ProjectRequestError } from "./project-api";

type AssetRow = {
  id: string;
  kind: AssetKind;
  state: AssetState;
  contentType: string;
  bytes: number;
  createdAt: string;
};
type Listing = { data: AssetRow[]; page: { nextCursor: string | null } };
type Grant = {
  url: string;
  expiresAt: string;
  contentType: string;
  bytes: number;
  purpose: GrantPurpose;
};
const names: Record<AssetKind, string> = {
  video: "Video",
  preview: "Preview",
  audio: "Narration",
  thumbnail: "Thumbnail",
  alignment: "Alignment data",
  timeline: "Timeline data",
  captions: "Captions",
  qa: "Quality report",
};
const states: Record<AssetState, string> = {
  staging: "Preparing",
  ready: "Ready",
  deleting: "Removing",
  deleted: "Removed",
};
const describeError = (error: unknown, fallback: string) =>
  error instanceof ProjectRequestError ? error.message : fallback;

function MediaAsset({ asset, ownerId }: { asset: AssetRow; ownerId: string }) {
  const [grant, setGrant] = useState<Grant | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const previewable =
    asset.state === "ready" && assetCanUse(asset.kind, "preview");
  const downloadable =
    asset.state === "ready" && assetCanUse(asset.kind, "download");
  const base = `/api/assets/${asset.id}`;

  useEffect(() => {
    if (!grant) return;
    const timer = window.setTimeout(
      () => {
        setGrant(null);
        setError("This media link expired. Prepare a new link to continue.");
      },
      Math.max(0, new Date(grant.expiresAt).getTime() - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [grant]);

  async function getLink(purpose: GrantPurpose) {
    setBusy(true);
    setError("");
    try {
      const { data } = await projectApi<{ data: Omit<Grant, "purpose"> }>(
        `${base}/access`,
        jsonCommand("POST", { purpose }, undefined, ownerId),
      );
      setGrant({ ...data, purpose });
    } catch (failure) {
      setError(describeError(failure, "Could not prepare a media link."));
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    setBusy(true);
    setError("");
    try {
      await projectApi(
        `${base}/revoke`,
        jsonCommand("POST", {}, undefined, ownerId),
      );
      setGrant(null);
      setError("Existing media links were revoked.");
    } catch (failure) {
      setError(
        describeError(failure, "Could not confirm media link revocation."),
      );
    } finally {
      setBusy(false);
    }
  }

  function unavailable() {
    setGrant(null);
    setError(
      "This media could not be opened. Prepare a fresh link to try again.",
    );
  }

  return (
    <li className="studio-card media-asset">
      <h2>{names[asset.kind]}</h2>
      <p>
        {states[asset.state]} ·{" "}
        {new Intl.NumberFormat("en", {
          notation: "compact",
          maximumFractionDigits: 1,
        }).format(asset.bytes)}{" "}
        bytes
      </p>
      <div className="project-actions">
        {previewable && (
          <button
            type="button"
            className="navigation-link"
            disabled={busy}
            onClick={() => getLink("preview")}
          >
            Prepare preview
          </button>
        )}
        {downloadable && (
          <button
            type="button"
            className="navigation-link"
            disabled={busy}
            onClick={() => getLink("download")}
          >
            Prepare download
          </button>
        )}
        {downloadable && (
          <button
            type="button"
            className="navigation-link"
            disabled={busy}
            onClick={revoke}
          >
            Revoke media links
          </button>
        )}
      </div>
      {busy && <p role="status">Updating media access…</p>}
      {grant?.purpose === "download" && (
        <p>
          <a href={grant.url} referrerPolicy="no-referrer" rel="noreferrer">
            Download {names[asset.kind].toLowerCase()}
          </a>
        </p>
      )}
      {grant?.purpose === "preview" &&
        (grant.contentType.startsWith("video/") ? (
          // biome-ignore lint/a11y/useMediaCaption: F12 delivers separate media assets. Caption association is part of video review.
          <video
            key={grant.url}
            controls
            playsInline
            crossOrigin="anonymous"
            preload="metadata"
            src={grant.url}
            onError={unavailable}
          />
        ) : grant.contentType.startsWith("audio/") ? (
          // biome-ignore lint/a11y/useMediaCaption: The inventory displays independent narration assets.
          <audio
            key={grant.url}
            controls
            crossOrigin="anonymous"
            preload="metadata"
            src={grant.url}
            onError={unavailable}
          />
        ) : (
          // biome-ignore lint/performance/noImgElement: Direct delivery preserves grant authorization and keeps private bytes out of the optimizer cache.
          <img
            key={grant.url}
            src={grant.url}
            crossOrigin="anonymous"
            referrerPolicy="no-referrer"
            alt={names[asset.kind]}
            onError={unavailable}
          />
        ))}
      {error && <p role="status">{error}</p>}
    </li>
  );
}

export function MediaLibrary({
  projectId,
  ownerId,
}: {
  projectId: string;
  ownerId: string;
}) {
  const [assets, setAssets] = useState<AssetRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(
    async (next?: string, signal?: AbortSignal) => {
      setLoading(true);
      setError("");
      try {
        const query = next ? `?cursor=${encodeURIComponent(next)}` : "";
        const listing = await projectApi<Listing>(
          `/api/projects/${projectId}/assets${query}`,
          { signal },
        );
        if (signal?.aborted) return;
        setAssets((rows) =>
          next
            ? [
                ...new Map(
                  [...rows, ...listing.data].map((asset) => [asset.id, asset]),
                ).values(),
              ]
            : listing.data,
        );
        setCursor(listing.page.nextCursor);
      } catch (failure) {
        if (!signal?.aborted)
          setError(describeError(failure, "Could not load project media."));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [projectId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(undefined, controller.signal);
    return () => controller.abort();
  }, [load]);

  return (
    <div aria-busy={loading}>
      {error && <p role="alert">{error}</p>}
      {loading && <p role="status">Loading project media…</p>}
      {!loading && !error && assets.length === 0 && (
        <p role="status">No media has been produced for this project yet.</p>
      )}
      {assets.length > 0 && (
        <ul className="media-library">
          {assets.map((asset) => (
            <MediaAsset key={asset.id} asset={asset} ownerId={ownerId} />
          ))}
        </ul>
      )}
      {error ? (
        <button
          className="navigation-link"
          type="button"
          onClick={() => load()}
        >
          Retry media list
        </button>
      ) : (
        cursor && (
          <button
            className="navigation-link"
            type="button"
            disabled={loading}
            onClick={() => load(cursor)}
          >
            Load more media
          </button>
        )
      )}
    </div>
  );
}
