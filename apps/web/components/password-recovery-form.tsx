"use client";

import Link from "next/link";
import { type FormEvent, useState, useSyncExternalStore } from "react";
import { maxPasswordLength, minPasswordLength } from "@/src/auth/password-policy";

function subscribeToFragment(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function readFragment() {
  return window.location.hash;
}

function serverFragment() {
  return "";
}

export function PasswordRecoveryForm() {
  const fragment = useSyncExternalStore(
    subscribeToFragment,
    readFragment,
    serverFragment,
  );
  const token = new URLSearchParams(fragment.slice(1)).get("token");
  const [complete, setComplete] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !token) return;
    const form = new FormData(event.currentTarget);
    const newPassword = form.get("newPassword");
    if (newPassword !== form.get("confirmation")) {
      setError("The passwords differ.");
      return;
    }

    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/session/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, newPassword }),
      });
      if (response.ok) {
        window.history.replaceState(
          window.history.state,
          "",
          window.location.pathname,
        );
        setComplete(true);
      } else {
        const body = await response.json();
        setError(
          body.error?.message ??
            "Password recovery is temporarily unavailable.",
        );
      }
    } catch {
      setError("Password recovery is temporarily unavailable.");
    } finally {
      setPending(false);
    }
  }

  if (complete) {
    return (
      <>
        <p role="status">Password updated. Sign in with your new password.</p>
        <Link className="navigation-link" href="/sign-in">
          Back to sign in
        </Link>
      </>
    );
  }
  if (!token)
    return <p>Open the recovery link provided by your studio operator.</p>;

  return (
    <form
      className="session-form"
      action="/api/session/reset-password"
      method="post"
      onSubmit={submit}
      aria-busy={pending}
    >
      <label>
        New password
        <input
          name="newPassword"
          type="password"
          autoComplete="new-password"
          required
          minLength={minPasswordLength}
          maxLength={maxPasswordLength}
        />
      </label>
      <label>
        Confirm password
        <input
          name="confirmation"
          type="password"
          autoComplete="new-password"
          required
          minLength={minPasswordLength}
          maxLength={maxPasswordLength}
        />
      </label>
      {error && (
        <p className="session-error" role="alert">
          {error}
        </p>
      )}
      <button
        className="navigation-link primary-action"
        type="submit"
        disabled={pending}
      >
        {pending ? "Updating password…" : "Update password"}
      </button>
    </form>
  );
}
