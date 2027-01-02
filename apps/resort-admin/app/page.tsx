"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import WebsiteCms from "./website-cms";
import OperationsDashboard from "./operations-dashboard";
import PackageDashboard from "./package-dashboard";

const API = `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001/api"}/v1`;
let apiCsrfToken = "";
type Profile = {
  id: string;
  email: string;
  displayName: string | null;
  scope: string;
  roles: string[];
  permissions: string[];
  resortId?: string;
  mfaEnabled: boolean;
};
type StaffMember = {
  userId: string;
  status: string;
  user: { email: string; displayName: string | null };
};
type UserSession = {
  id: string;
  scope: string;
  ipAddress: string | null;
  expiresAt: string;
  current: boolean;
};
type LoginEvent = {
  id: string;
  success: boolean;
  reason: string | null;
  createdAt: string;
};
type LoginResponse =
  | { requiresResortSelection: true; resorts: Array<{ id: string; name: string }> }
  | { userId: string; resortId?: string; scope: string };

function csrfToken(): string {
  if (apiCsrfToken) return apiCsrfToken;
  return (
    document.cookie
      .split("; ")
      .find((cookie) => cookie.startsWith("castouri_csrf="))
      ?.slice("castouri_csrf=".length) ?? ""
  );
}

function rememberCsrfToken(response: Response) {
  const token = response.headers.get("x-csrf-token");
  if (token) apiCsrfToken = token;
}

async function api<T>(path: string, method = "GET", data?: unknown): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (!["GET", "HEAD"].includes(method)) headers["x-csrf-token"] = csrfToken();
  const response = await fetch(`${API}${path}`, {
    method,
    credentials: "include",
    headers,
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
  rememberCsrfToken(response);
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.message ?? `Request failed (${response.status})`);
  }
  return response.status === 204 ? (undefined as T) : response.json();
}

export default function ResortAdmin() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [screen, setScreen] = useState<"login" | "forgot" | "invite" | "reset">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [resortOptions, setResortOptions] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedResortId, setSelectedResortId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("receptionist");
  const [mfaCode, setMfaCode] = useState("");
  const [mfaSecret, setMfaSecret] = useState("");
  const [inviteToken, setInviteToken] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [sessions, setSessions] = useState<UserSession[]>([]);
  const [history, setHistory] = useState<LoginEvent[]>([]);
  const [showWebsiteCms, setShowWebsiteCms] = useState(false);
  const [showAccountSettings, setShowAccountSettings] = useState(false);
  const [showPackageDashboard, setShowPackageDashboard] = useState(false);

  const loadProfile = useCallback(async (reportFailure = false): Promise<boolean> => {
    try {
      const current = await api<Profile>("/auth/me");
      if (current.scope !== "resort") {
        setProfile(null);
        if (reportFailure) {
          setError(
            "This is not a resort account session. Sign in with an authorized resort account.",
          );
        }
        return false;
      }
      setProfile(current);
      setDisplayName(current.displayName ?? "");
      const [currentSessions, loginHistory] = await Promise.all([
        api<UserSession[]>("/auth/sessions"),
        api<LoginEvent[]>("/auth/login-history"),
      ]);
      setSessions(currentSessions);
      setHistory(loginHistory);
      if (current.permissions.includes("staff.read")) {
        setStaff(await api<StaffMember[]>("/auth/staff"));
      }
      return true;
    } catch (reason) {
      setProfile(null);
      if (reportFailure) {
        setError(reason instanceof Error ? reason.message : "Could not load the resort session.");
      }
      return false;
    }
  }, []);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  async function submit(event: FormEvent<HTMLFormElement>, action: () => Promise<void>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }

  async function login() {
    const result = await api<LoginResponse>("/auth/login", "POST", {
      email,
      password,
      ...(selectedResortId ? { resort_id: selectedResortId } : {}),
      scope: "resort",
      mfa_code: mfaCode || undefined,
    });
    if ("requiresResortSelection" in result) {
      setResortOptions(result.resorts);
      setSelectedResortId("");
      setMessage("Select one of your resort memberships to continue.");
      return;
    }
    setResortOptions([]);
    setShowAccountSettings(false);
    if (!(await loadProfile(true))) return;
    setMessage("Signed in securely.");
  }

  if (profile) {
    if (showPackageDashboard && profile.permissions.includes("resort.manage")) {
      return (
        <PackageDashboard
          displayName={profile.displayName}
          email={profile.email}
          onBack={() => setShowPackageDashboard(false)}
          onSignOut={() =>
            void submit({ preventDefault() {} } as FormEvent<HTMLFormElement>, async () => {
              await api("/auth/logout", "POST");
              setProfile(null);
            })
          }
        />
      );
    }
    if (showWebsiteCms && profile.permissions.includes("website.manage")) {
      return <WebsiteCms onBack={() => setShowWebsiteCms(false)} />;
    }
    if (!showAccountSettings) {
      return (
        <OperationsDashboard
          profile={profile}
          onWebsite={() => setShowWebsiteCms(true)}
          onPackageManagement={() => setShowPackageDashboard(true)}
          onAccount={() => setShowAccountSettings(true)}
          onSignOut={() =>
            void submit({ preventDefault() {} } as FormEvent<HTMLFormElement>, async () => {
              await api("/auth/logout", "POST");
              setProfile(null);
            })
          }
        />
      );
    }
    const canInvite = profile.permissions.includes("staff.invite");
    const canManageStaff = profile.permissions.includes("staff.manage");
    return (
      <main className="shell">
        <header className="topbar">
          <a className="brand" href="/" aria-label="Velora Cove Resort admin home">
            <img src="/velora-cove-logo.svg" alt="Velora Cove" />
            <span>RESORT ADMIN</span>
          </a>
          <div className="account-actions">
            <button className="button secondary" onClick={() => setShowAccountSettings(false)}>
              Back to dashboard
            </button>
            <button
              className="button secondary"
              onClick={() =>
                void submit({ preventDefault() {} } as FormEvent<HTMLFormElement>, async () => {
                  await api("/auth/logout", "POST");
                  setProfile(null);
                })
              }
            >
              Sign out
            </button>
          </div>
        </header>
        <section className="welcome">
          <p className="eyebrow">RESORT ADMINISTRATION</p>
          <h1>Welcome{profile.displayName ? `, ${profile.displayName}` : ""}</h1>
          <p>
            {profile.email} · {profile.roles.join(", ")}
          </p>
        </section>
        {profile.permissions.includes("website.manage") && (
          <button className="button" onClick={() => setShowWebsiteCms(true)}>
            Open website studio
          </button>
        )}
        <p className="notice" role="status">
          {message}
        </p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <section className="grid">
          <article className="card">
            <h2>Account profile</h2>
            <form
              onSubmit={(event) =>
                void submit(event, async () => {
                  await api("/auth/me", "PATCH", { displayName });
                  await loadProfile();
                  setMessage("Profile updated.");
                })
              }
            >
              <label>
                Display name
                <input
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                />
              </label>
              <button className="button" disabled={busy}>
                Save profile
              </button>
            </form>
            <form
              className="spaced"
              onSubmit={(event) =>
                void submit(event, async () => {
                  await api("/auth/password/change", "POST", {
                    currentPassword: password,
                    newPassword,
                  });
                  setPassword("");
                  setNewPassword("");
                  setMessage("Password changed. Sign in again with the new password.");
                  setProfile(null);
                })
              }
            >
              <h3>Change password</h3>
              <label>
                Current password
                <input
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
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
              <button className="button secondary" disabled={busy}>
                Update password
              </button>
            </form>
            <div className="spaced">
              <h3>Multi-factor authentication</h3>
              {mfaSecret && (
                <p className="mono">Add this secret to your authenticator: {mfaSecret}</p>
              )}
              {!profile.mfaEnabled ? (
                <form
                  onSubmit={(event) =>
                    void submit(event, async () => {
                      if (!mfaSecret) {
                        const setup = await api<{ secret: string }>("/auth/mfa/setup", "POST", {});
                        setMfaSecret(setup.secret);
                      } else {
                        await api("/auth/mfa/enable", "POST", { code: mfaCode });
                        setMfaSecret("");
                        setMfaCode("");
                        await loadProfile();
                      }
                    })
                  }
                >
                  {mfaSecret && (
                    <label>
                      Authenticator code
                      <input
                        value={mfaCode}
                        onChange={(event) => setMfaCode(event.target.value)}
                        inputMode="numeric"
                      />
                    </label>
                  )}
                  <button className="button secondary">
                    {mfaSecret ? "Enable MFA" : "Set up MFA"}
                  </button>
                </form>
              ) : (
                <p>MFA is enabled on this account.</p>
              )}
              {profile.mfaEnabled && (
                <form
                  className="spaced"
                  onSubmit={(event) =>
                    void submit(event, async () => {
                      await api("/auth/mfa/disable", "POST", { password, code: mfaCode });
                      setPassword("");
                      setMfaCode("");
                      await loadProfile();
                      setMessage("MFA disabled.");
                    })
                  }
                >
                  <label>
                    Current password
                    <input
                      type="password"
                      autoComplete="current-password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      required
                    />
                  </label>
                  <label>
                    Authenticator code
                    <input
                      inputMode="numeric"
                      value={mfaCode}
                      onChange={(event) => setMfaCode(event.target.value)}
                      required
                    />
                  </label>
                  <button className="button secondary">Disable MFA</button>
                </form>
              )}
            </div>
            <div className="spaced">
              <h3>Active sessions</h3>
              <ul className="staff-list">
                {sessions.map((session) => (
                  <li key={session.id}>
                    <span>
                      <strong>
                        {session.scope}
                        {session.current ? " · current" : ""}
                      </strong>
                      <small>
                        {session.ipAddress || "Unknown IP"} · expires{" "}
                        {new Date(session.expiresAt).toLocaleString()}
                      </small>
                    </span>
                    {!session.current && (
                      <button
                        className="text-button"
                        onClick={() =>
                          void submit(
                            { preventDefault() {} } as FormEvent<HTMLFormElement>,
                            async () => {
                              await api(`/auth/sessions/${session.id}/revoke`, "POST", {});
                              setSessions(await api<UserSession[]>("/auth/sessions"));
                            },
                          )
                        }
                      >
                        Revoke
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
            <div className="spaced">
              <h3>Recent sign-ins</h3>
              <ul className="staff-list">
                {history.slice(0, 8).map((entry) => (
                  <li key={entry.id}>
                    <span>
                      <strong>
                        {entry.success ? "Successful sign-in" : "Unsuccessful sign-in"}
                      </strong>
                      <small>
                        {entry.reason || "Authentication succeeded"} ·{" "}
                        {new Date(entry.createdAt).toLocaleString()}
                      </small>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </article>
          {profile.permissions.includes("staff.read") && (
            <article className="card">
              <h2>Resort staff</h2>
              <ul className="staff-list">
                {staff.map((member) => (
                  <li key={member.userId}>
                    <span>
                      <strong>{member.user.displayName || member.user.email}</strong>
                      <small>
                        {member.user.email} · {member.status}
                      </small>
                    </span>
                    {canManageStaff && (
                      <button
                        className="text-button"
                        onClick={() =>
                          void submit(
                            { preventDefault() {} } as FormEvent<HTMLFormElement>,
                            async () => {
                              const status = member.status === "active" ? "inactive" : "active";
                              await api(`/auth/staff/${member.userId}/status`, "PATCH", { status });
                              setStaff(await api<StaffMember[]>("/auth/staff"));
                            },
                          )
                        }
                      >
                        {member.status === "active" ? "Deactivate" : "Activate"}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {canInvite && (
                <form
                  className="spaced"
                  onSubmit={(event) =>
                    void submit(event, async () => {
                      await api("/auth/staff/invitations", "POST", {
                        email: inviteEmail,
                        roleCode: inviteRole,
                      });
                      setInviteEmail("");
                      setMessage("Invitation sent by email.");
                    })
                  }
                >
                  <h3>Invite staff member</h3>
                  <label>
                    Email
                    <input
                      type="email"
                      value={inviteEmail}
                      onChange={(event) => setInviteEmail(event.target.value)}
                      required
                    />
                  </label>
                  <label>
                    Role
                    <select
                      value={inviteRole}
                      onChange={(event) => setInviteRole(event.target.value)}
                    >
                      {[
                        "general_manager",
                        "reservation_manager",
                        "receptionist",
                        "accountant",
                        "marketing_manager",
                        "housekeeping_staff",
                        "maintenance_staff",
                      ].map((role) => (
                        <option key={role} value={role}>
                          {role.replaceAll("_", " ")}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button className="button">Send invitation</button>
                </form>
              )}
            </article>
          )}
        </section>
      </main>
    );
  }

  return (
    <main className="shell login-shell">
      <a className="brand" href="/" aria-label="Velora Cove Resort admin home">
        <img src="/velora-cove-logo.svg" alt="Velora Cove" />
        <span>RESORT ADMIN</span>
      </a>
      <section className="login-card">
        <p className="eyebrow">RESORT ADMINISTRATION</p>
        <h1>
          {screen === "login"
            ? "Sign in to your resort"
            : screen === "forgot"
              ? "Reset your password"
              : screen === "invite"
                ? "Accept a staff invitation"
                : "Choose a new password"}
        </h1>
        <p className="muted">
          {screen === "login"
            ? "Manage your property with secure, role-based access."
            : screen === "forgot"
              ? "We’ll send a reset link if the account exists."
              : screen === "invite"
                ? "Confirm your invitation to join the resort team."
                : "Paste the reset token from your email to set a new password."}
        </p>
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
          <form onSubmit={(event) => void submit(event, login)}>
            <label>
              Email
              <input
                type="email"
                autoComplete="username"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setResortOptions([]);
                  setSelectedResortId("");
                }}
                required
              />
            </label>
            <label>
              Password
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setResortOptions([]);
                  setSelectedResortId("");
                }}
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
            {resortOptions.length > 0 && (
              <label>
                Resort
                <select
                  value={selectedResortId}
                  onChange={(event) => setSelectedResortId(event.target.value)}
                  required
                >
                  <option value="" disabled>
                    Select your resort
                  </option>
                  {resortOptions.map((resort) => (
                    <option key={resort.id} value={resort.id}>
                      {resort.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              className="button full"
              disabled={busy || (resortOptions.length > 0 && !selectedResortId)}
            >
              {busy ? "Signing in…" : resortOptions.length > 0 ? "Continue" : "Sign in"}
            </button>
            <button
              className="text-button"
              type="button"
              onClick={() => {
                setError("");
                setMessage("");
                setScreen("forgot");
              }}
            >
              Forgot password?
            </button>
          </form>
        ) : screen === "forgot" ? (
          <form
            onSubmit={(event) =>
              void submit(event, async () => {
                await api("/auth/password/forgot", "POST", { email });
                setScreen("reset");
                setMessage("If the account exists, password reset instructions have been sent.");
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
        ) : screen === "invite" ? (
          <form
            onSubmit={(event) =>
              void submit(event, async () => {
                await api("/auth/staff/invitations/accept", "POST", {
                  token: inviteToken,
                  password,
                  displayName,
                });
                setPassword("");
                setScreen("login");
                setMessage("Invitation accepted. You can now sign in.");
              })
            }
          >
            <label>
              Invitation token
              <input
                value={inviteToken}
                onChange={(event) => setInviteToken(event.target.value)}
                required
              />
            </label>
            <label>
              Display name
              <input
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                required
              />
            </label>
            <label>
              Password
              <input
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                minLength={12}
                required
              />
            </label>
            <button className="button full" disabled={busy}>
              Accept invitation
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
        {screen === "login" && (
          <button className="text-button" type="button" onClick={() => setScreen("invite")}>
            Accept a staff invitation
          </button>
        )}
      </section>
    </main>
  );
}
