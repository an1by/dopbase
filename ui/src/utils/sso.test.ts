import { describe, expect, it } from "vitest";
import { ssoErrorMessage } from "./sso";

describe("ssoErrorMessage", () => {
  it("picks the message for a known reason", () => {
    expect(ssoErrorMessage("expired")).toMatch(/expired/);
    expect(ssoErrorMessage("cancelled")).toMatch(/cancelled/);
    expect(ssoErrorMessage("rate_limited")).toMatch(/Too many/);
  });

  it("falls back to the generic message for an unknown reason", () => {
    expect(ssoErrorMessage("no_such_reason")).toBe(ssoErrorMessage("failed"));
  });

  it.each(["toString", "constructor", "__proto__", "hasOwnProperty"])(
    "treats the built-in object name %s as an unknown reason",
    (reason) => {
      expect(ssoErrorMessage(reason)).toBe(ssoErrorMessage("failed"));
    },
  );

  it.each([undefined, null, "", 3, ["expired"]])(
    "returns nothing when there is no reason (%s)",
    (reason) => {
      expect(ssoErrorMessage(reason)).toBeNull();
    },
  );
});
