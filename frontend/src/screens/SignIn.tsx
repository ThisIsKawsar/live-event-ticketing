import { useState, type FormEvent } from "react";
import { Notice, PageTitle } from "../components/common";
import { ApiError, errorMessage, signIn } from "../lib/api";
import { navigate } from "../lib/router";
import { getSession } from "../lib/session";

export function SignIn({ next, reason }: { next: string; reason?: string }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await signIn(username.trim(), password);
      const home = getSession()?.role === "organizer" ? "/organizer" : "/";
      navigate(next === "/" ? home : next, true);
    } catch (failure) {
      setError(
        failure instanceof ApiError && failure.status === 401
          ? "That username and password do not match."
          : errorMessage(failure),
      );
      setBusy(false);
    }
  }

  return (
    <div className="narrow">
      <PageTitle sub={reason}>Sign in</PageTitle>
      <form className="panel form" onSubmit={submit}>
        <label>
          Username
          <input
            autoComplete="username"
            autoCapitalize="none"
            required
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />
        </label>
        <label>
          Password
          <input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <div role="alert">{error && <Notice tone="error" title={error} />}</div>
        <button className="button button-primary" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
      <details className="hint">
        <summary>Demo accounts</summary>
        <p>
          Customers: customer or customer2, password customer123. Organizer: organizer, password
          organizer123.
        </p>
      </details>
    </div>
  );
}
