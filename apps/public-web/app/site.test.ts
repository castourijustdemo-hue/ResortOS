import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  headers: async () => ({ get: (name: string) => (name === "host" ? "localhost:3000" : null) }),
}));

import { loadWebsite } from "./site";

describe("loadWebsite API failures", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("returns an explicit unavailable state when the API connection is refused", async () => {
    vi.stubEnv("RESORT_SLUG", "castouri-resort-a");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("fetch failed")));
    vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(loadWebsite("/")).resolves.toEqual({
      data: null,
      error: { type: "unreachable" },
    });
  });

  it("uses the configured local resort slug in the server-to-API request", async () => {
    vi.stubEnv("RESORT_SLUG", "castouri-resort-a");
    const fetch = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetch);

    await loadWebsite("/");

    const requestUrl = new URL(fetch.mock.calls[0][0] as string);
    expect(requestUrl.searchParams.get("resort")).toBe("castouri-resort-a");
    expect(requestUrl.searchParams.get("domain")).toBe("localhost:3000");
  });

  it("requires a local resort configuration instead of accepting a URL-provided slug", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    await expect(loadWebsite("/")).resolves.toEqual({
      data: null,
      error: { type: "tenant-not-configured" },
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not fall back to localhost in production when no API URL is configured", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("INTERNAL_API_URL", "");
    vi.stubEnv("NEXT_PUBLIC_API_URL", "");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(loadWebsite("/")).resolves.toEqual({
      data: null,
      error: { type: "api-not-configured" },
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not use the local resort setting in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("RESORT_SLUG", "castouri-resort-a");
    vi.stubEnv("INTERNAL_API_URL", "https://api.example.test/api");
    const fetch = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetch);

    await loadWebsite("/");

    const requestUrl = new URL(fetch.mock.calls[0][0] as string);
    expect(requestUrl.searchParams.has("resort")).toBe(false);
  });
});
