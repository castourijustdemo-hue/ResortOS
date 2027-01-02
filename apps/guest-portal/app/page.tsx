"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";

const API = `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001/api"}/v1`;
let apiCsrfToken = "";
type Screen = "login" | "register" | "verify" | "forgot" | "reset";
type Guest = {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
};
type Booking = {
  id: string;
  reference: string;
  status: string;
  paymentStatus: string;
  currency: string;
  total: string;
  checkIn: string;
  checkOut: string;
};
type PrivacyRequest = {
  id: string;
  requestType: string;
  status: string;
  requestedAt: string;
};
type Profile = {
  email: string;
  displayName: string | null;
  resortId?: string;
  permissions: string[];
};

function csrfToken(): string {
  if (apiCsrfToken) return apiCsrfToken;
  const name = "castouri_csrf=";
  return (
    document.cookie
      .split("; ")
      .find((cookie) => cookie.startsWith(name))
      ?.slice(name.length) ?? ""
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

export default function GuestPortal() {
  const [screen, setScreen] = useState<Screen>("login");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [guest, setGuest] = useState<Guest | null>(null);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [privacyRequests, setPrivacyRequests] = useState<PrivacyRequest[]>([]);
  const [resortId, setResortId] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [token, setToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const loadSession = useCallback(async () => {
    try {
      const current = await api<Profile>("/auth/me");
      setProfile(current);
      const [currentGuest, currentBookings, currentRequests] = await Promise.all([
        api<Guest>("/auth/guest/me"),
        api<Booking[]>("/auth/guest/bookings"),
        api<PrivacyRequest[]>("/resort-operations/crm/guest/self/privacy-requests"),
      ]);
      setGuest(currentGuest);
      setBookings(currentBookings);
      setPrivacyRequests(currentRequests);
    } catch {
      setProfile(null);
      setGuest(null);
      setBookings([]);
      setPrivacyRequests([]);
    }
  }, []);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  useEffect(() => {
    if (guest) {
      setFirstName(guest.firstName);
      setLastName(guest.lastName);
      setPhone(guest.phone ?? "");
    }
  }, [guest]);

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

  async function runAction(action: () => Promise<void>) {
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

  if (profile && guest) {
    return (
      <main className="shell">
        <header className="topbar">
          <a className="brand" href="/">
            Castouri <span>Guest Portal</span>
          </a>
          <button
            className="button secondary"
            onClick={() =>
              void api("/auth/logout", "POST")
                .then(() => {
                  setProfile(null);
                  setGuest(null);
                })
                .catch((reason) => setError(String(reason)))
            }
          >
            Sign out
          </button>
        </header>
        <section className="welcome">
          <p className="eyebrow">YOUR STAY, MADE SIMPLE</p>
          <h1>Hello, {guest.firstName}</h1>
          <p>Manage your guest profile and view reservations for this resort.</p>
        </section>
        {message && (
          <p className="notice" role="status">
            {message}
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <section className="grid">
          <article className="card">
            <h2>Your profile</h2>
            <form
              onSubmit={(event) =>
                void submit(event, async () => {
                  const updated = await api<Guest>("/auth/guest/me", "PATCH", {
                    first_name: firstName,
                    last_name: lastName,
                    phone,
                  });
                  setGuest(updated);
                  setMessage("Guest profile updated.");
                })
              }
            >
              <label>
                First name
                <input
                  value={firstName}
                  onChange={(event) => setFirstName(event.target.value)}
                  required
                />
              </label>
              <label>
                Last name
                <input
                  value={lastName}
                  onChange={(event) => setLastName(event.target.value)}
                  required
                />
              </label>
              <label>
                Email
                <input value={guest.email ?? profile.email} readOnly />
              </label>
              <label>
                Phone
                <input value={phone} onChange={(event) => setPhone(event.target.value)} />
              </label>
              <button className="button">Save profile</button>
            </form>
            <div className="spaced">
              <h3>Account password</h3>
              <form
                onSubmit={(event) =>
                  void submit(event, async () => {
                    await api("/auth/password/change", "POST", {
                      currentPassword: password,
                      newPassword,
                    });
                    setPassword("");
                    setNewPassword("");
                    setMessage("Password changed. Please sign in again.");
                    setProfile(null);
                    setGuest(null);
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
                <button className="button secondary">Change password</button>
              </form>
            </div>
          </article>
          <article className="card">
            <h2>Your bookings</h2>
            {bookings.length === 0 ? (
              <p>No bookings are linked to your guest account yet.</p>
            ) : (
              <ul className="booking-list">
                {bookings.map((booking) => (
                  <li key={booking.id}>
                    <div>
                      <strong>{booking.reference}</strong>
                      <small>
                        {new Date(booking.checkIn).toLocaleDateString()} –{" "}
                        {new Date(booking.checkOut).toLocaleDateString()}
                      </small>
                    </div>
                    <div className="booking-meta">
                      <span>
                        {booking.status} · payment {booking.paymentStatus}
                      </span>
                      <strong>
                        {booking.currency} {booking.total}
                      </strong>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </article>
        </section>
        <section className="card spaced">
          <h2>Your data rights</h2>
          <p>
            Download a copy of your guest profile and request deletion. Booking and financial
            records may be retained where required by law.
          </p>
          <div className="actions">
            <button
              className="button secondary"
              onClick={() =>
                void runAction(async () => {
                  const data = await api<unknown>("/resort-operations/crm/guest/self/export");
                  const url = URL.createObjectURL(
                    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
                  );
                  const link = document.createElement("a");
                  link.href = url;
                  link.download = "guest-data.json";
                  link.click();
                  URL.revokeObjectURL(url);
                  await loadSession();
                  setMessage("Your data export has been prepared.");
                })
              }
            >
              Download my data
            </button>
            <button
              className="button secondary"
              onClick={() => {
                if (!window.confirm("Submit a request to delete your guest profile?")) return;
                void runAction(async () => {
                  await api("/resort-operations/crm/guest/self/privacy-requests", "POST", {
                    requestType: "deletion",
                  });
                  setPrivacyRequests(
                    await api<PrivacyRequest[]>(
                      "/resort-operations/crm/guest/self/privacy-requests",
                    ),
                  );
                  setMessage("Your deletion request has been submitted for review.");
                });
              }}
            >
              Request profile deletion
            </button>
          </div>
          {privacyRequests.map((request) => (
            <p key={request.id}>
              {request.requestType} request · {request.status} ·{" "}
              {new Date(request.requestedAt).toLocaleDateString()}
            </p>
          ))}
        </section>
      </main>
    );
  }

  return (
    <main className="shell login-shell">
      <a className="brand" href="/">
        Castouri <span>Guest Portal</span>
      </a>
      <section className="login-card">
        <p className="eyebrow">GUEST SELF-SERVICE</p>
        <h1>
          {
            (
              {
                login: "Welcome back",
                register: "Create a guest account",
                verify: "Verify your email",
                forgot: "Reset your password",
                reset: "Choose a new password",
              } as Record<Screen, string>
            )[screen]
          }
        </h1>
        <p className="muted">Your account is private to your resort and your own guest records.</p>
        {message && (
          <p className="notice" role="status">
            {message}
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {screen === "login" && (
          <form
            onSubmit={(event) =>
              void submit(event, async () => {
                await api("/auth/login", "POST", {
                  email,
                  password,
                  resort_id: resortId,
                  scope: "guest",
                });
                await loadSession();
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
              Resort ID
              <input
                value={resortId}
                onChange={(event) => setResortId(event.target.value)}
                required
              />
            </label>
            <button className="button full" disabled={busy}>
              Sign in
            </button>
            <div className="links">
              <button type="button" className="text-button" onClick={() => setScreen("register")}>
                Create account
              </button>
              <button type="button" className="text-button" onClick={() => setScreen("forgot")}>
                Forgot password?
              </button>
            </div>
          </form>
        )}
        {screen === "register" && (
          <form
            onSubmit={(event) =>
              void submit(event, async () => {
                await api("/auth/guest/register", "POST", {
                  resort_id: resortId,
                  email,
                  password,
                  first_name: firstName,
                  last_name: lastName,
                });
                setScreen("verify");
                setMessage("Check your email for the verification token before signing in.");
              })
            }
          >
            <label>
              First name
              <input
                value={firstName}
                onChange={(event) => setFirstName(event.target.value)}
                required
              />
            </label>
            <label>
              Last name
              <input
                value={lastName}
                onChange={(event) => setLastName(event.target.value)}
                required
              />
            </label>
            <label>
              Email
              <input
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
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
            <label>
              Resort ID
              <input
                value={resortId}
                onChange={(event) => setResortId(event.target.value)}
                required
              />
            </label>
            <button className="button full" disabled={busy}>
              Create account
            </button>
            <button type="button" className="text-button" onClick={() => setScreen("login")}>
              Back to sign in
            </button>
          </form>
        )}
        {screen === "verify" && (
          <form
            onSubmit={(event) =>
              void submit(event, async () => {
                await api("/auth/email/verification/confirm", "POST", { token });
                setScreen("login");
                setMessage("Email verified. You can now sign in.");
              })
            }
          >
            <label>
              Email
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </label>
            <label>
              Verification token
              <input value={token} onChange={(event) => setToken(event.target.value)} required />
            </label>
            <button className="button full">Verify email</button>
            <button
              type="button"
              className="text-button"
              onClick={() =>
                void submit({ preventDefault() {} } as FormEvent<HTMLFormElement>, async () => {
                  await api("/auth/email/verification/request", "POST", { email });
                  setMessage("If verification is needed, instructions have been sent.");
                })
              }
            >
              Resend verification email
            </button>
          </form>
        )}
        {screen === "forgot" && (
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
            <button className="button full">Send reset instructions</button>
            <button type="button" className="text-button" onClick={() => setScreen("login")}>
              Back to sign in
            </button>
          </form>
        )}
        {screen === "reset" && (
          <form
            onSubmit={(event) =>
              void submit(event, async () => {
                await api("/auth/password/reset", "POST", { token, password: newPassword });
                setScreen("login");
                setMessage("Password updated. You can now sign in.");
              })
            }
          >
            <label>
              Reset token
              <input value={token} onChange={(event) => setToken(event.target.value)} required />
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
            <button className="button full">Update password</button>
            <button type="button" className="text-button" onClick={() => setScreen("login")}>
              Back to sign in
            </button>
          </form>
        )}
      </section>
    </main>
  );
}
