import { createHash, randomBytes } from "node:crypto";

export function createGuestPortalToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashGuestPortalToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function guestPortalTokenExpiry(checkOut: Date): Date {
  const expiry = new Date(checkOut);
  expiry.setUTCDate(expiry.getUTCDate() + 30);
  expiry.setUTCHours(23, 59, 59, 999);
  return expiry;
}

export function guestPortalUrl(token: string): string {
  const baseUrl = (process.env.GUEST_PORTAL_BASE_URL ?? "http://localhost:3003").replace(
    /\/+$/,
    "",
  );
  const url = new URL("/stay", baseUrl);
  url.searchParams.set("access", token);
  return url.toString();
}
