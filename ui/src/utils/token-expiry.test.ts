import { describe, expect, it } from "vitest";
import { expiryDate, tokenExpiresIn } from "./token-expiry";

describe("tokenExpiresIn", () => {
  it("accepts the maximum custom duration in hours", () => {
    expect(tokenExpiresIn("custom", "26280", "h")).toBe("26280h");
  });

  it("accepts the maximum custom duration in days", () => {
    expect(tokenExpiresIn("custom", "1095", "d")).toBe("1095d");
  });

  it("passes a preset through", () => {
    expect(tokenExpiresIn("7d", "", "h")).toBe("7d");
  });

  it("refuses a choice that is not a preset", () => {
    expect(() => tokenExpiresIn("10y", "", "h")).toThrow(
      "Choose a valid expiry.",
    );
  });

  it("caps runner tokens at a year", () => {
    expect(tokenExpiresIn("custom", "365", "d", 365)).toBe("365d");
    expect(tokenExpiresIn("custom", "8760", "h", 365)).toBe("8760h");
    expect(() => tokenExpiresIn("custom", "366", "d", 365)).toThrow(
      "Enter a value from 1 to 365 days.",
    );
    expect(() => tokenExpiresIn("custom", "8761", "h", 365)).toThrow(
      "Enter a value from 1 to 8760 hours.",
    );
  });

  it.each([
    ["", "Enter a whole number of hours or days."],
    ["-1", "Enter a whole number of hours or days."],
    ["1.5", "Enter a whole number of hours or days."],
    ["0", "Enter a value from 1 to 1095 days."],
    ["1096", "Enter a value from 1 to 1095 days."],
    ["999999999999999999999", "Enter a value from 1 to 1095 days."],
  ])("refuses %j days with the right message", (amount, message) => {
    expect(() => tokenExpiresIn("custom", amount, "d")).toThrow(message);
  });

  it("rejects an unknown unit", () => {
    expect(() => tokenExpiresIn("custom", "3", "w")).toThrow(
      "Enter a whole number of hours or days.",
    );
  });
});

describe("expiryDate", () => {
  it("adds hours or days, and has no date for never", () => {
    const from = new Date("2026-01-01T00:00:00Z");
    expect(expiryDate("12h", from)?.toISOString()).toBe(
      "2026-01-01T12:00:00.000Z",
    );
    expect(expiryDate("2d", from)?.toISOString()).toBe(
      "2026-01-03T00:00:00.000Z",
    );
    expect(expiryDate("never", from)).toBeNull();
  });

  it("has no date for an unknown unit", () => {
    expect(expiryDate("3w", new Date("2026-01-01T00:00:00Z"))).toBeNull();
  });
});
