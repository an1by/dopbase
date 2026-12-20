import { describe, expect, it } from "vitest";
import {
  formatAge,
  formatBytes,
  formatDateTime,
  formatDays,
  formatDuration,
  formatHosting,
  formatRelativeTime,
  formatLevel,
  formatList,
  formatRole,
} from "./format";

const NOW = new Date("2026-08-28T12:00:00Z");

describe("formatRelativeTime", () => {
  it("renders just now for very fresh timestamps", () => {
    expect(formatRelativeTime("2026-08-28T11:59:50Z", NOW)).toBe("just now");
  });

  it("renders minutes and hours", () => {
    expect(formatRelativeTime("2026-08-28T11:30:00Z", NOW)).toBe("30m ago");
    expect(formatRelativeTime("2026-08-28T09:00:00Z", NOW)).toBe("3h ago");
  });

  it("renders days and months", () => {
    expect(formatRelativeTime("2026-08-20T12:00:00Z", NOW)).toBe("8d ago");
    expect(formatRelativeTime("2026-05-01T12:00:00Z", NOW)).toBe("3mo ago");
    expect(formatRelativeTime("2025-06-01T12:00:00Z", NOW)).toBe("1y ago");
  });

  it("falls back to a dash for unparseable input", () => {
    expect(formatRelativeTime("not-a-date", NOW)).toBe("—");
  });
});

describe("formatAge", () => {
  it("says now under a minute", () => {
    expect(formatAge("2026-08-28T12:00:00Z", NOW)).toBe("now");
    expect(formatAge("2026-08-28T11:59:01Z", NOW)).toBe("now");
  });

  it("uses one unit, changing at each edge", () => {
    expect(formatAge("2026-08-28T11:59:00Z", NOW)).toBe("1m");
    expect(formatAge("2026-08-28T11:00:01Z", NOW)).toBe("59m");
    expect(formatAge("2026-08-28T11:00:00Z", NOW)).toBe("1h");
    expect(formatAge("2026-08-27T12:00:01Z", NOW)).toBe("23h");
    expect(formatAge("2026-08-27T12:00:00Z", NOW)).toBe("1d");
  });

  it("counts days up to a year, with no month unit", () => {
    expect(formatAge("2026-05-01T12:00:00Z", NOW)).toBe("119d");
    expect(formatAge("2025-08-29T12:00:00Z", NOW)).toBe("364d");
    expect(formatAge("2025-08-28T12:00:00Z", NOW)).toBe("1y");
    expect(formatAge("2023-08-01T12:00:00Z", NOW)).toBe("3y");
  });

  it("treats a time in the future as now and bad input as a dash", () => {
    expect(formatAge("2026-08-28T12:05:00Z", NOW)).toBe("now");
    expect(formatAge("not-a-date", NOW)).toBe("—");
  });
});

describe("formatDateTime", () => {
  it("returns the raw input when unparseable", () => {
    expect(formatDateTime("not-a-date")).toBe("not-a-date");
  });
});

describe("formatBytes", () => {
  it("formats zero and negative values", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(-10)).toBe("0 B");
  });

  it("formats bytes, kilobytes, and megabytes", () => {
    expect(formatBytes(500)).toBe("500 B");
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(formatBytes(20480)).toBe("20 KB");
    expect(formatBytes(1572864)).toBe("1.5 MB");
  });

  it("moves to the next unit when rounding reaches 1024", () => {
    expect(formatBytes(1048575)).toBe("1.0 MB");
  });

  it("stays in terabytes past the last unit", () => {
    expect(formatBytes(1024 ** 5)).toBe("1024 TB");
  });

  it("can round up, so a size over a limit never reads as the limit", () => {
    expect(formatBytes(64 * 1024 + 1, { roundUp: true })).toBe("65 KB");
    expect(formatBytes(1536 + 1, { roundUp: true })).toBe("1.6 KB");
  });
});

describe("formatDays", () => {
  it("says day for one", () => {
    expect(formatDays(1)).toBe("1 day");
  });

  it.each([
    [7, "7 days"],
    [365, "365 days"],
  ])("says days for %i", (days, text) => {
    expect(formatDays(days)).toBe(text);
  });
});

describe("formatDuration", () => {
  it("formats zero and negative values as 0s", () => {
    expect(formatDuration(0)).toBe("0s");
    expect(formatDuration(-10)).toBe("0s");
    expect(formatDuration(NaN)).toBe("0s");
  });

  it("formats seconds", () => {
    expect(formatDuration(45)).toBe("45s");
  });

  it("formats minutes and seconds", () => {
    expect(formatDuration(60)).toBe("1m");
    expect(formatDuration(125)).toBe("2m 5s");
  });

  it("formats hours and minutes", () => {
    expect(formatDuration(3600)).toBe("1h");
    expect(formatDuration(7500)).toBe("2h 5m");
  });

  it("formats days and hours", () => {
    expect(formatDuration(86400)).toBe("1d");
    expect(formatDuration(93600)).toBe("1d 2h");
  });
});

describe("formatRole", () => {
  it("names each role and passes unknown ones through", () => {
    expect(formatRole("root")).toBe("Root Administrator");
    expect(formatRole("member")).toBe("Member");
    expect(formatRole("ai_agent")).toBe("AI Agent");
    expect(formatRole("auditor")).toBe("auditor");
  });
});

describe("formatLevel", () => {
  it("names each access level", () => {
    expect(formatLevel("metadata")).toBe("Names only");
    expect(formatLevel("project_manager")).toBe("Project manager");
    expect(formatLevel("none")).toBe("No access");
  });
});

describe("formatList", () => {
  it("joins names the way a sentence would", () => {
    expect(formatList([])).toBe("");
    expect(formatList(["staging"])).toBe("staging");
    expect(formatList(["staging", "prod"])).toBe("staging and prod");
    expect(formatList(["staging", "prod", "qa"])).toBe("staging, prod and qa");
  });
});

describe("formatHosting", () => {
  it("calls a dopbase.dev workspace Secure cloud", () => {
    expect(formatHosting("acme.dopbase.dev")).toBe("Secure cloud");
    expect(formatHosting("eu.acme.Dopbase.dev")).toBe("Secure cloud");
  });

  it("calls every other host Self-hosted", () => {
    expect(formatHosting("localhost")).toBe("Self-hosted");
    expect(formatHosting("dopbase.dev")).toBe("Self-hosted");
    expect(formatHosting("vault.acme.com")).toBe("Self-hosted");
    expect(formatHosting("dopbase.dev.evil.com")).toBe("Self-hosted");
    expect(formatHosting("notdopbase.dev")).toBe("Self-hosted");
  });
});
