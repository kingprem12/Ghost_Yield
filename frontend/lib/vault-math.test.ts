import { describe, expect, it } from "vitest";
import { formatAprBps, MAX_UINT256, projectPending, rewardsOver, runwayOrNull, SECONDS_PER_YEAR } from "./vault-math";

const E18 = 10n ** 18n;

describe("rewardsOver", () => {
  it("matches the contract formula, rounding down", () => {
    // 10,000 mUSDC at 12% for one day: 10_000e18 * 1200 * 86_400 / (10_000 * 31_536_000).
    expect(rewardsOver(10_000n * E18, 1200n, 86_400n)).toBe(3_287_671_232_876_712_328n);
  });

  it("pays exactly the APR over a year", () => {
    expect(rewardsOver(100n * E18, 1200n, SECONDS_PER_YEAR)).toBe(12n * E18);
  });

  it("is zero without principal, rate or time", () => {
    expect(rewardsOver(0n, 1200n, 1n)).toBe(0n);
    expect(rewardsOver(E18, 0n, 1n)).toBe(0n);
    expect(rewardsOver(E18, 1200n, 0n)).toBe(0n);
    expect(rewardsOver(E18, 1200n, -5n)).toBe(0n);
  });
});

describe("projectPending", () => {
  const base = { principal: 10_000n * E18, pending: 5n, aprBps: 1200n, runwaySeconds: 10n ** 12n, elapsedMs: 1000 };

  it("adds what accrued since the snapshot", () => {
    expect(projectPending(base)).toBe(5n + 38_051_750_380_517n);
    expect(projectPending({ ...base, elapsedMs: 1500.9 })).toBe(5n + 57_077_625_570_776n);
  });

  it("stops at the reserve runway, as the contract does", () => {
    expect(projectPending({ ...base, runwaySeconds: 2n, elapsedMs: 10_000 })).toBe(5n + 76_103_500_761_035n);
  });

  it("treats an unbounded runway as no cap", () => {
    expect(projectPending({ ...base, runwaySeconds: MAX_UINT256 })).toBe(5n + 38_051_750_380_517n);
  });

  it("returns the on-chain value when there is nothing to project", () => {
    expect(projectPending({ ...base, elapsedMs: 0 })).toBe(5n);
    expect(projectPending({ ...base, elapsedMs: -200 })).toBe(5n);
    expect(projectPending({ ...base, elapsedMs: Number.NaN })).toBe(5n);
    expect(projectPending({ ...base, principal: 0n })).toBe(5n);
    expect(projectPending({ ...base, aprBps: 0n })).toBe(5n);
  });
});

describe("formatAprBps", () => {
  it.each([
    [1200n, "12%"],
    [1250n, "12.5%"],
    [1205n, "12.05%"],
    [1n, "0.01%"],
    [0n, "0%"],
    [100_000n, "1000%"],
  ])("formats %s basis points as %s", (bps, text) => {
    expect(formatAprBps(bps)).toBe(text);
  });
});

describe("runwayOrNull", () => {
  it("maps the contract's 'no emission' sentinel to null", () => {
    expect(runwayOrNull(MAX_UINT256)).toBeNull();
    expect(runwayOrNull(5n)).toBe(5n);
  });
});
