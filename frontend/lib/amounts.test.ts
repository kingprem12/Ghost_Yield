import { describe, expect, it } from "vitest";
import {
  amountToInput,
  describeAmountError,
  formatAmount,
  formatChartNumber,
  formatChartTick,
  formatExact,
  formatTokenAuto,
  parseAmount,
  toChartNumber,
} from "./amounts";

const E18 = 10n ** 18n;

describe("parseAmount", () => {
  it.each([
    ["12", 12n * E18],
    ["12.5", 125n * 10n ** 17n],
    [".5", 5n * 10n ** 17n],
    ["12.", 12n * E18],
    [" 7 ", 7n * E18],
    ["0.000000000000000001", 1n],
    ["123456789012345678901234567890", 123456789012345678901234567890n * E18],
  ])("reads %j exactly, without floating point", (input, expected) => {
    expect(parseAmount(input)).toEqual({ ok: true, value: expected });
  });

  it.each(["", "   "])("treats %j as empty", (input) => {
    expect(parseAmount(input)).toEqual({ ok: false, reason: "empty" });
  });

  it.each(["abc", "1,000", "-5", "+5", "1e5", "1.2.3", ".", "0x10", "١٢"])("rejects %j", (input) => {
    expect(parseAmount(input)).toEqual({ ok: false, reason: "invalid" });
  });

  it.each(["0", "0.000", "00"])("rejects zero (%j)", (input) => {
    expect(parseAmount(input)).toEqual({ ok: false, reason: "zero" });
  });

  it("rejects more decimals than the token has", () => {
    expect(parseAmount("0.0000000000000000001")).toEqual({ ok: false, reason: "precision" });
    expect(parseAmount("1.255", 2)).toEqual({ ok: false, reason: "precision" });
    expect(parseAmount("1.25", 2)).toEqual({ ok: true, value: 125n });
  });

  it("explains every rejection in words", () => {
    expect(describeAmountError("empty")).toBe("Enter an amount.");
    expect(describeAmountError("invalid")).toBe("Use digits and one decimal point, without commas or signs.");
    expect(describeAmountError("precision")).toBe("mUSDC has 18 decimal places; remove the extra digits.");
    expect(describeAmountError("zero")).toBe("Enter an amount greater than zero.");
  });
});

describe("formatAmount", () => {
  it("groups thousands and keeps two decimals by default", () => {
    expect(formatAmount(1_234_567_891n * 10n ** 15n)).toBe("1,234,567.89");
    expect(formatAmount(0n)).toBe("0.00");
  });

  it("truncates instead of rounding up, so a balance never looks larger than it is", () => {
    expect(formatAmount(1_999n * 10n ** 15n)).toBe("1.99");
  });

  it("trims trailing zeros down to minFraction", () => {
    expect(formatAmount(15n * 10n ** 17n, { maxFraction: 6, minFraction: 2 })).toBe("1.50");
    expect(formatAmount(E18, { maxFraction: 6, minFraction: 0 })).toBe("1");
  });

  it("supports other decimals, no grouping and negative values", () => {
    expect(formatAmount(12_345n, { decimals: 2 })).toBe("123.45");
    expect(formatAmount(1_234n * E18, { grouping: false })).toBe("1234.00");
    expect(formatAmount(-15n * 10n ** 17n)).toBe("-1.50");
  });
});

describe("formatExact", () => {
  it("echoes a typed amount with every significant digit and no padding", () => {
    expect(formatExact(10_000n * E18)).toBe("10,000");
    expect(formatExact(125n * 10n ** 15n)).toBe("0.125");
    expect(formatExact(1n)).toBe("0.000000000000000001");
  });
});

describe("formatTokenAuto", () => {
  it("uses two decimals for ordinary amounts", () => {
    expect(formatTokenAuto(328n * 10n ** 16n)).toBe("3.28");
    expect(formatTokenAuto(10n ** 16n)).toBe("0.01");
    expect(formatTokenAuto(0n)).toBe("0.00");
  });

  it("shows up to six decimals for dust, so a small reward doesn't read as zero", () => {
    expect(formatTokenAuto(867n * 10n ** 12n)).toBe("0.000867");
    expect(formatTokenAuto(5n * 10n ** 14n)).toBe("0.0005");
  });

  it("says less than a millionth instead of rounding to zero", () => {
    expect(formatTokenAuto(10n ** 11n)).toBe("<0.000001");
    expect(formatTokenAuto(-1n)).toBe("-<0.000001");
  });
});

describe("conversions for inputs and charts", () => {
  it("fills an input with the exact decimal string", () => {
    expect(amountToInput(15n * 10n ** 17n)).toBe("1.5");
    expect(amountToInput(10_000n * E18)).toBe("10000");
  });

  it("converts to a number only for drawing", () => {
    expect(toChartNumber(25n * 10n ** 17n)).toBe(2.5);
  });

  it("labels chart values compactly", () => {
    expect(formatChartNumber(0)).toBe("0");
    expect(formatChartNumber(12_345)).toBe("12.35K");
    expect(formatChartNumber(1_234.567)).toBe("1,234.57");
    expect(formatChartNumber(0.000123456)).toBe("0.000123");
  });

  it("uses one notation for every tick on an axis", () => {
    // The axis that once read "5,000" next to "10K".
    expect([0, 5_000, 10_000, 15_000].map((tick) => formatChartTick(tick, 15_000))).toEqual(["0", "5K", "10K", "15K"]);
    expect([0, 2_500, 5_000, 7_500].map((tick) => formatChartTick(tick, 7_500))).toEqual(["0", "2,500", "5,000", "7,500"]);
    expect([0, 0.002, 0.004].map((tick) => formatChartTick(tick, 0.008))).toEqual(["0", "0.002", "0.004"]);
  });
});
