"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import PlatformDashboard from "./platform-dashboard";

const API = `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001/api"}/v1`;
let apiCsrfToken = "";
type Profile = {
  id: string;
  email: string;
  displayName: string | null;
  scope: string;
  roles: string[];
  permissions: string[];
  mfaEnabled: boolean;
};
type PlatformRole = {
  code: string;
  name: string;
  permissions: { permission: { code: string; name: string } }[];
};

function csrfToken(): string {
  if (apiCsrfToken) return apiCsrfToken;
  const cookie = "castouri_csrf=";
  return (
    document.cookie
      .split("; ")
      .find((part) => part.startsWith(cookie))
      ?.slice(cookie.length) ?? ""
  );
}

function rememberCsrfToken(response: Response) {
  const token = response.headers.get("x-csrf-token");
  if (token) apiCsrfToken = token;
}

async function api<T>(path: string, method = "GET", data?: unknown): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(method === "GET" || method === "HEAD" ? {} : { "x-csrf-token": csrfToken() }),
    },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
  rememberCsrfToken(response);
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.message ?? `Request failed (${response.status})`);
  }
  return response.status === 204 ? (undefined as T) : response.json();
}

export default function PlatformAdmin() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [roles, setRoles] = useState<PlatformRole[]>([]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [screen, setScreen] = useState<"login" | "forgot" | "reset">("login");
  const [resetToken, setResetToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const loadProfile = useCallback(async () => {
    try {
      const current = await api<Profile>("/auth/me");
      if (current.scope !== "platform") {
        setProfile(null);
        setRoles([]);
        setError(
          "This is a resort account session. Sign in with a platform administrator account.",
        );
        return;
      }
      setProfile(current);
      if (current.permissions.includes("platform.roles.manage")) {
        setRoles(await api<PlatformRole[]>("/auth/platform/roles"));
      }
    } catch {
      setProfile(null);
    }
  }, []);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  async function submit(event: FormEvent<HTMLFormElement>, action: () => Promise<void>) {
    event.preventDefault();
    setError("");
    setMessage("");
    setBusy(true);
    try {
      await action();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }

  if (profile) {
    return (
      <main className="shell">
        <header className="topbar">
          <a className="brand" href="/" aria-label="Velora Cove Platform admin home">
            <img src="/velora-cove-logo.svg" alt="Velora Cove" />
            <span>PLATFORM ADMIN</span>
          </a>
          <button
            className="button secondary"
            onClick={() =>
              void api("/auth/logout", "POST")
                .then(() => setProfile(null))
                .catch((reason) => setError(String(reason)))
            }
          >
            Sign out
          </button>
        </header>
        <PlatformDashboard profile={profile} roles={roles} />
      </main>
    );
  }

  return (
    <main className="shell login-shell">
      <a className="brand" href="/" aria-label="Velora Cove Platform admin home">
        <img src="/velora-cove-logo.svg" alt="Velora Cove" />
        <span>PLATFORM ADMIN</span>
      </a>
      <section className="login-card">
        <p className="eyebrow">PLATFORM ADMINISTRATION</p>
        <h1>
          {screen === "login"
            ? "Sign in to the platform"
            : screen === "forgot"
              ? "Reset your password"
              : "Choose a new password"}
        </h1>
        <p className="muted">Platform access uses a separate privileged session.</p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {message && (
          <p className="notice" role="status">
            {message}
          </p>
        )}
        {screen === "login" ? (
          <form
            onSubmit={(event) =>
              void submit(event, async () => {
                await api("/auth/login", "POST", {
                  email,
                  password,
                  scope: "platform",
                  mfa_code: mfaCode || undefined,
                });
                await loadProfile();
                setMessage("Signed in securely.");
              })
            }
          >
            <label>
              Email
              <input
                type="email"
                autoComplete="username"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </label>
            <label>
              Password
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </label>
            <label>
              MFA code (if enabled)
              <input
                inputMode="numeric"
                value={mfaCode}
                onChange={(event) => setMfaCode(event.target.value)}
              />
            </label>
            <button className="button full" disabled={busy}>
              Sign in
            </button>
            <button className="text-button" type="button" onClick={() => setScreen("forgot")}>
              Forgot password?
            </button>
          </form>
        ) : screen === "forgot" ? (
          <form
            onSubmit={(event) =>
              void submit(event, async () => {
                await api("/auth/password/forgot", "POST", { email });
                setScreen("reset");
                setMessage("If the account exists, reset instructions have been sent.");
              })
            }
          >
            <label>
              Account email
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </label>
            <button className="button full" disabled={busy}>
              Send reset instructions
            </button>
            <button className="text-button" type="button" onClick={() => setScreen("login")}>
              Back to sign in
            </button>
          </form>
        ) : (
          <form
            onSubmit={(event) =>
              void submit(event, async () => {
                await api("/auth/password/reset", "POST", {
                  token: resetToken,
                  password: newPassword,
                });
                setScreen("login");
                setResetToken("");
                setNewPassword("");
                setMessage("Password updated. You can now sign in.");
              })
            }
          >
            <label>
              Reset token
              <input
                value={resetToken}
                onChange={(event) => setResetToken(event.target.value)}
                required
              />
            </label>
            <label>
              New password
              <input
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                minLength={12}
                required
              />
            </label>
            <button className="button full" disabled={busy}>
              Update password
            </button>
            <button className="text-button" type="button" onClick={() => setScreen("login")}>
              Back to sign in
            </button>
          </form>
        )}
      </section>
    </main>
  );
}
