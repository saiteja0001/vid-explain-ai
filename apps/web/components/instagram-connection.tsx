"use client";

import { useEffect, useState } from "react";
import type { readConnection } from "@/src/instagram/repository";
import { jsonCommand, ProjectRequestError, projectApi } from "./project-api";

type Connection = Awaited<ReturnType<typeof readConnection>>;
type Pending = { key: string; revision: number };
const endpoint = "/api/instagram/connection";
const definitiveDisconnectErrors = new Set([
  "VALIDATION_FAILED",
  "REVISION_CONFLICT",
  "IDEMPOTENCY_KEY_REUSED",
]);

export function InstagramConnection({
  ownerId,
  configured,
  initialNotice,
  returnProjectId,
}: {
  ownerId: string;
  configured: boolean;
  initialNotice: string;
  returnProjectId?: string;
}) {
  const [connection, setConnection] = useState<Connection>(null);
  const [notice, setNotice] = useState(initialNotice);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [pending, setPending] = useState<Pending | null>(null);
  const storageKey = `videxplain:instagram-disconnect:v1:${ownerId}`;

  // biome-ignore lint/correctness/useExhaustiveDependencies: Reload increments loadAttempt to trigger this request.
  useEffect(() => {
    const controller = new AbortController();
    try {
      const raw = sessionStorage.getItem(storageKey);
      const value = raw ? JSON.parse(raw) : null;
      if (
        value &&
        typeof value.key === "string" &&
        Number.isInteger(value.revision)
      )
        setPending({ key: value.key, revision: value.revision });
    } catch {
      // The connection can still be inspected when tab storage is unavailable.
    }
    projectApi<{ data: Connection }>(endpoint, {
      signal: controller.signal,
      headers: { "X-Studio-Account": ownerId },
    })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        setConnection(data);
        setLoaded(true);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setNotice("Could not load the Instagram connection.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [storageKey, ownerId, loadAttempt]);

  async function start() {
    setBusy(true);
    setNotice("");
    try {
      const { data } = await projectApi<{
        data: { authorizationUrl: string };
      }>(
        "/api/instagram/connect",
        jsonCommand(
          "POST",
          returnProjectId ? { returnProjectId } : {},
          undefined,
          ownerId,
        ),
      );
      const url = new URL(data.authorizationUrl);
      const direct =
        url.origin === "https://www.instagram.com" &&
        url.pathname === "/oauth/authorize";
      const unified =
        url.origin === "https://www.facebook.com" &&
        url.pathname === "/dialog/oauth";
      if (url.username || url.password || (!direct && !unified))
        throw Error("Unexpected Instagram authorization URL.");
      window.location.assign(url.href);
    } catch (error) {
      setNotice(
        error instanceof ProjectRequestError
          ? error.message
          : "Could not start Instagram authorization.",
      );
      setBusy(false);
    }
  }

  async function disconnect() {
    if (
      !pending &&
      (!connection ||
        !window.confirm(
          connection.pendingIntentCount > 0
            ? "Disconnect Instagram? Pending posts will pause. VidExplain will still check submissions already sent to Instagram."
            : "Disconnect this Instagram account?",
        ))
    )
      return;
    const request = pending ?? {
      key: crypto.randomUUID(),
      revision: connection?.revision ?? 0,
    };
    setBusy(true);
    setNotice("");
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(request));
      setPending(request);
    } catch {
      setNotice("This tab could not save disconnect recovery.");
      setBusy(false);
      return;
    }
    try {
      const { data } = await projectApi<{
        data: { pausedIntentCount: number; reconciliationPending: boolean };
      }>(
        endpoint,
        jsonCommand(
          "DELETE",
          {
            expectedRevision: request.revision,
            confirmPausePending: true,
          },
          request.key,
          ownerId,
        ),
      );
      sessionStorage.removeItem(storageKey);
      setPending(null);
      setLoading(true);
      setLoadAttempt((value) => value + 1);
      setNotice(
        [
          "Instagram account disconnected.",
          ...(data.pausedIntentCount ? ["Pending posts were paused."] : []),
          ...(data.reconciliationPending
            ? [
                "VidExplain is still checking submissions already sent to Instagram.",
              ]
            : []),
        ].join(" "),
      );
    } catch (error) {
      if (
        error instanceof ProjectRequestError &&
        error.code &&
        definitiveDisconnectErrors.has(error.code)
      ) {
        sessionStorage.removeItem(storageKey);
        setPending(null);
        setLoading(true);
        setLoadAttempt((value) => value + 1);
        setNotice(error.message);
      } else if (
        error instanceof ProjectRequestError &&
        (error.status === 401 || error.status === 403)
      ) {
        setNotice(
          `${error.message} The disconnect request is saved for recovery.`,
        );
      } else {
        setNotice(
          "Could not confirm disconnect. Check the result before starting another change.",
        );
      }
    } finally {
      setBusy(false);
    }
  }

  const labels = {
    connected: "Connected",
    expiring: "Authorization expiring",
    reconnect_required: "Reconnect required",
    disconnected: "Disconnected",
  };
  return (
    <section className="studio-card">
      <h2>
        {connection?.account
          ? `@${connection.account.username}`
          : "Instagram account"}
      </h2>
      {loading && <p>Checking your connection…</p>}
      {loaded && !loading && (
        <p>{labels[connection?.state ?? "disconnected"]}</p>
      )}
      {!configured && (
        <p>Instagram connection is unavailable on this deployment.</p>
      )}
      {notice && <p role="status">{notice}</p>}
      <div className="workspace-actions">
        {!loading && !loaded && (
          <button
            className="button button-secondary"
            type="button"
            onClick={() => {
              setLoading(true);
              setLoadAttempt((value) => value + 1);
            }}
          >
            Check connection
          </button>
        )}
        {configured && loaded && !pending && (
          <button
            className="button button-primary"
            type="button"
            disabled={busy || loading}
            onClick={start}
          >
            {connection?.account ? "Reconnect Instagram" : "Connect Instagram"}
          </button>
        )}
        {(connection?.account || pending) && (
          <button
            className="button button-quiet-danger"
            type="button"
            disabled={busy || loading}
            onClick={disconnect}
          >
            {pending ? "Check disconnect" : "Disconnect"}
          </button>
        )}
        {returnProjectId && (
          <a
            className="button button-secondary"
            href={`/projects/${returnProjectId}/video`}
          >
            Back to video
          </a>
        )}
      </div>
    </section>
  );
}
