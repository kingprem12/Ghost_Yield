import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { niceStep, thinMarkers, timeTicks, TimeSeries, valueTicks, type ChartPoint, type TimeSeriesProps } from "./time-series";

const T0 = Date.UTC(2026, 11, 2, 10, 0, 0);
const MINUTE = 60_000;

describe("axis helpers", () => {
  it.each([
    [0.7, 1],
    [1.5, 2],
    [2.2, 2.5],
    [3, 5],
    [7_500, 10_000],
    [0, 1],
    [Number.NaN, 1],
  ])("rounds a step of %s up to %s", (raw, nice) => {
    expect(niceStep(raw)).toBe(nice);
  });

  it("starts value ticks at zero and covers the maximum", () => {
    expect(valueTicks(10_000)).toEqual([0, 2_500, 5_000, 7_500, 10_000]);
    expect(valueTicks(10_000.000038)).toEqual([0, 5_000, 10_000, 15_000]);
    expect(valueTicks(0)).toEqual([0, 0.25]);
  });

  it("aligns time ticks to the clock", () => {
    const start = T0 + 7 * MINUTE;
    const { ticks, step } = timeTicks(start, start + 2 * 60 * MINUTE, 5);
    expect(step).toBe(30 * MINUTE);
    expect(ticks.map((t) => new Date(t).toISOString().slice(11, 16))).toEqual(["10:30", "11:00", "11:30", "12:00"]);
  });

  it("drops markers that would overlap an earlier one", () => {
    const at = (x: number, y: number) => ({ x, y });
    expect(thinMarkers([at(0, 0), at(3, 0), at(12, 0), at(12, 20)], (p) => p)).toEqual([at(0, 0), at(12, 0), at(12, 20)]);
  });
});

const POINTS: ChartPoint[] = [
  { t: T0, v: 10, label: "Deposit" },
  { t: T0 + 30 * MINUTE, v: 30, label: "Deposit" },
];

function chart(props: Partial<TimeSeriesProps> = {}) {
  return render(
    <TimeSeries
      title="Total deposits"
      unit="mUSDC"
      points={POINTS}
      start={T0 - MINUTE}
      end={T0 + 60 * MINUTE}
      tone="copper"
      formatValue={(value) => String(value)}
      emptyMessage="No deposits in this range."
      {...props}
    />,
  );
}

describe("TimeSeries", () => {
  it("summarises itself and can be read point by point from the keyboard", async () => {
    const user = userEvent.setup();
    chart();
    const group = screen.getByRole("group", { name: "Total deposits: 2 points, latest 30 mUSDC. Use the arrow keys to read each point." });
    const live = group.querySelector("[aria-live=polite]");

    await user.tab();
    expect(group).toHaveFocus();
    await user.keyboard("{End}");
    expect(live).toHaveTextContent("30 mUSDC, Deposit, Dec 2, 10:30:00 AM");
    await user.keyboard("{ArrowLeft}");
    expect(live).toHaveTextContent("10 mUSDC, Deposit, Dec 2, 10:00:00 AM");
    await user.keyboard("{Escape}");
    expect(live).toBeEmptyDOMElement();
  });

  it("draws a marker per event unless events pile onto the same pixels", () => {
    const { container, unmount } = chart();
    expect(container.querySelectorAll("circle")).toHaveLength(2);
    unmount();

    const burst = Array.from({ length: 5 }, (_, i) => ({ t: T0 + i * 1_000, v: 10, label: "Compound" }));
    const crowded = chart({ points: burst });
    expect(crowded.container.querySelectorAll("circle")).toHaveLength(1);
  });

  it("includes the estimate as the newest readable point", async () => {
    const user = userEvent.setup();
    const { container } = chart({ estimate: { from: POINTS[1], to: { t: T0 + 50 * MINUTE, v: 31 }, label: "Estimated now" } });
    expect(container.querySelector("path[stroke-dasharray]")).not.toBeNull();
    await user.tab();
    await user.keyboard("{End}");
    expect(screen.getByRole("group").querySelector("[aria-live=polite]")).toHaveTextContent("31 mUSDC, Estimated now");
  });

  it("offers the same data as a table, newest first", () => {
    chart({ view: "table" });
    const rows = screen.getAllByRole("row");
    expect(rows.map((row) => row.textContent)).toEqual(["TimeEventmUSDC", "Dec 2, 10:30:00 AMDeposit30", "Dec 2, 10:00:00 AMDeposit10"]);
  });

  it("explains an empty range and takes no focus", () => {
    chart({ points: [] });
    expect(screen.getByText("No deposits in this range.")).toBeVisible();
    expect(screen.getByRole("group", { name: "Total deposits: No deposits in this range." })).toHaveAttribute("tabindex", "-1");
  });
});
