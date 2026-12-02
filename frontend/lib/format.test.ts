import { describe, expect, it } from "vitest";
import { formatCountdown, formatDuration, formatFullTimestamp, formatRelative, formatTimestamp, shortHex } from "./format";

// vitest.config.ts runs the suite in UTC.
const NOW = Date.UTC(2026, 11, 2, 18, 0, 0);

describe("shortHex", () => {
  it("keeps the head and tail", () => {
    expect(shortHex("0x9cA609EE5675212561A71c1b59dF9A813DC8C652")).toBe("0x9cA6…C652");
    expect(shortHex("init1hzasek4q2zuu3l479ax3mpk044zfjvdjg674hk", 10, 6)).toBe("init1hzase…g674hk");
  });

  it("leaves values that wouldn't get shorter alone", () => {
    expect(shortHex("0x1234")).toBe("0x1234");
    // head (6) + ellipsis + tail (4) = 11 characters: the boundary.
    expect(shortHex("0x123456789")).toBe("0x123456789");
    expect(shortHex("0x1234567890")).toBe("0x1234…7890");
  });
});

describe("formatTimestamp", () => {
  it("shows only the time for today", () => {
    expect(formatTimestamp(Date.UTC(2026, 11, 2, 15, 42, 45), NOW)).toBe("3:42:45 PM");
  });

  it("adds the date otherwise", () => {
    expect(formatTimestamp(Date.UTC(2026, 11, 1, 15, 42, 45), NOW)).toBe("Dec 1, 3:42 PM");
  });

  it("has a full form for tooltips", () => {
    expect(formatFullTimestamp(Date.UTC(2026, 11, 1, 9, 5, 7))).toBe("Dec 1, 2026, 9:05:07 AM");
  });
});

describe("formatRelative", () => {
  it.each([
    [5_000, "just now"],
    [30_000, "30 s ago"],
    [4 * 60_000, "4 min ago"],
    [2 * 3_600_000, "2 h ago"],
    [3 * 86_400_000, "3 days ago"],
  ])("describes %i ms ago as %s", (ago, text) => {
    expect(formatRelative(NOW - ago, NOW)).toBe(text);
  });
});

describe("formatCountdown", () => {
  it.each([
    [0, "0:00"],
    [-5_000, "0:00"],
    [30_000, "0:30"],
    [581_000, "9:41"],
    [3_725_000, "1:02:05"],
    [86_400_000, "1 day 0 h"],
    [(3 * 86_400 + 4 * 3_600) * 1000, "3 days 4 h"],
  ])("shows %i ms as %s", (ms, text) => {
    expect(formatCountdown(ms)).toBe(text);
  });
});

describe("formatDuration", () => {
  it.each([
    [416n * 365n * 86_400n, "416 years"],
    [400n * 86_400n, "400 days"],
    [12n * 86_400n, "12 days"],
    [5n * 3_600n, "5 h"],
    [3n * 60n, "3 min"],
    [30n, "30 s"],
  ])("shows %s seconds as %s", (seconds, text) => {
    expect(formatDuration(seconds)).toBe(text);
  });
});
