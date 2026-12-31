import { enforceConciergeSafety } from "./ai-concierge.safety";

describe("enforceConciergeSafety", () => {
  it("replaces unverified availability and price claims", () => {
    expect(
      enforceConciergeSafety("A room is currently available for $250.", new Set(), "en"),
    ).toContain("don’t have a live availability result");
  });

  it("allows availability and price claims after live booking tools return", () => {
    const tools = new Set(["search_availability"]);
    expect(enforceConciergeSafety("A room is currently available for $250.", tools, "en")).toBe(
      "A room is currently available for $250.",
    );
  });

  it("never allows the assistant to claim a reservation or payment is confirmed", () => {
    const tools = new Set(["create_checkout_session"]);
    expect(
      enforceConciergeSafety("Your reservation is confirmed and payment received.", tools, "en"),
    ).toContain("can’t confirm a reservation or payment");
  });

  it("localizes safety responses to a supported guest language", () => {
    expect(enforceConciergeSafety("No rooms are available.", new Set(), "es-MX")).toContain(
      "No tengo un resultado",
    );
  });
});
