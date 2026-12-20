import { afterEach, describe, expect, it } from "vitest";
import { useServerStatus } from "./use-server-status";

interface HappyDomWindow {
  happyDOM: { setURL(url: string): void };
}

const startUrl = window.location.href;

afterEach(() => {
  (window as unknown as HappyDomWindow).happyDOM.setURL(startUrl);
});

describe("useServerStatus", () => {
  it("names the server the page came from", () => {
    (window as unknown as HappyDomWindow).happyDOM.setURL(
      "https://vault.dopbase.com/login",
    );

    expect(useServerStatus().endpoint).toBe("https://vault.dopbase.com");
  });
});
