"use client";

import { useState } from "react";

export function SignOutButton() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function signOut() {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/session/sign-out", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!response.ok) throw new Error("Sign-out failed.");
      window.location.replace("/sign-in");
    } catch {
      setError("Sign-out is temporarily unavailable.");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <button
        className="navigation-link"
        type="button"
        onClick={signOut}
        disabled={pending}
      >
        {pending ? "Signing out…" : "Sign out"}
      </button>
      {error && (
        <p className="session-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
