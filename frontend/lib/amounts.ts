import { formatUnits } from "viem";

export const TOKEN_SYMBOL = "mUSDC";
export const TOKEN_DECIMALS = 18;

export type AmountError = "empty" | "invalid" | "precision" | "zero";
export type AmountParse = { ok: true; value: bigint } | { ok: false; reason: AmountError };

const AMOUNT_PATTERN = /^(\d+)?(?:\.(\d*))?$/;

/**
 * Parses user input into base units without going through floating point.
 * Accepts "12", "12.5", ".5" and "12."; rejects signs, exponents, separators
 * and more fractional digits than the token has.
 */
export function parseAmount(input: string, decimals = TOKEN_DECIMALS): AmountParse {
  const text = input.trim();
  if (text === "") return { ok: false, reason: "empty" };

  const match = AMOUNT_PATTERN.exec(text);
  const whole = match?.[1];
  const fraction = match?.[2] ?? "";
  if (!match || (whole === undefined && fraction === "")) return { ok: false, reason: "invalid" };
  if (fraction.length > decimals) return { ok: false, reason: "precision" };

  const scale = 10n ** BigInt(decimals);
  const value = BigInt(whole ?? "0") * scale + BigInt(fraction.padEnd(decimals, "0") || "0");
  if (value === 0n) return { ok: false, reason: "zero" };
  return { ok: true, value };
}

export function describeAmountError(reason: AmountError, decimals = TOKEN_DECIMALS): string {
  switch (reason) {
    case "empty":
      return "Enter an amount.";
    case "invalid":
      return "Use digits and one decimal point, without commas or signs.";
    case "precision":
      return `${TOKEN_SYMBOL} has ${decimals} decimal places; remove the extra digits.`;
    case "zero":
      return "Enter an amount greater than zero.";
  }
}

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export type FormatOptions = {
  decimals?: number;
  /** Digits kept after the point. Extra digits are truncated, never rounded up. */
  maxFraction?: number;
  /** Trailing zeros are trimmed down to this many digits. */
  minFraction?: number;
  grouping?: boolean;
};

/**
 * Formats base units exactly. Truncates instead of rounding so a balance is never shown
 * as larger than it is (a rounded-up "max" would fail on chain).
 */
export function formatAmount(value: bigint, options: FormatOptions = {}): string {
  const { decimals = TOKEN_DECIMALS, maxFraction = 2, grouping = true } = options;
  const minFraction = Math.min(options.minFraction ?? maxFraction, maxFraction);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const scale = 10n ** BigInt(decimals);

  const whole = (abs / scale).toString();
  let fraction = (abs % scale).toString().padStart(decimals, "0").slice(0, maxFraction);
  while (fraction.length > minFraction && fraction.endsWith("0")) fraction = fraction.slice(0, -1);

  const wholeText = grouping ? groupThousands(whole) : whole;
  return `${negative ? "-" : ""}${wholeText}${fraction ? `.${fraction}` : ""}`;
}

/** Every significant digit, no padding: echoes an amount the user typed ("10,000", "0.125"). */
export function formatExact(value: bigint, decimals = TOKEN_DECIMALS): string {
  return formatAmount(value, { decimals, maxFraction: decimals, minFraction: 0 });
}

/** Two decimals for ordinary amounts, more for dust so a small reward doesn't read as zero. */
export function formatTokenAuto(value: bigint, decimals = TOKEN_DECIMALS): string {
  if (value === 0n) return "0.00";
  const abs = value < 0n ? -value : value;
  const cent = 10n ** BigInt(Math.max(decimals - 2, 0));
  if (abs >= cent) return formatAmount(value, { decimals, maxFraction: 2 });
  const micro = 10n ** BigInt(Math.max(decimals - 6, 0));
  if (abs >= micro) return formatAmount(value, { decimals, maxFraction: 6, minFraction: 2 });
  return value < 0n ? "-<0.000001" : "<0.000001";
}

/** Exact decimal string for an input field ("Max" buttons). */
export function amountToInput(value: bigint, decimals = TOKEN_DECIMALS): string {
  return formatUnits(value, decimals);
}

/** Lossy conversion for charts and axes only. */
export function toChartNumber(value: bigint, decimals = TOKEN_DECIMALS): number {
  return Number(formatUnits(value, decimals));
}

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
const plain = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const fine = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 3 });

const compactTick = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

/**
 * Axis labels. Every tick on one axis uses the same notation, chosen by the axis maximum,
 * so a scale never reads "5,000" next to "10K".
 */
export function formatChartTick(value: number, axisMax: number): string {
  if (value === 0) return "0";
  if (axisMax >= 10_000) return compactTick.format(value);
  return formatChartNumber(value);
}

/** Axis and tooltip labels for chart numbers. */
export function formatChartNumber(value: number): string {
  const abs = Math.abs(value);
  if (abs === 0) return "0";
  if (abs >= 10_000) return compact.format(value);
  if (abs >= 1) return plain.format(value);
  return fine.format(value);
}
