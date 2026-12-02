"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { formatChartTick } from "@/lib/amounts";
import { cn } from "@/lib/utils";

export type ChartTone = "copper" | "verdigris";

const TONE: Record<ChartTone, string> = {
  copper: "var(--copper)",
  verdigris: "var(--verdigris)",
};

export type ChartPoint = {
  t: number;
  v: number;
  /** What happened at this point, e.g. "Deposit". Points without a label are carried values. */
  label?: string;
};

export type ChartEstimate = { from: ChartPoint; to: ChartPoint; label: string };

export type TimeSeriesProps = {
  title: string;
  unit: string;
  points: ChartPoint[];
  start: number;
  end: number;
  tone: ChartTone;
  formatValue: (value: number) => string;
  emptyMessage: string;
  /** Hold the last value flat to the right edge (state that is fully realized). */
  holdToEnd?: boolean;
  /** Dashed segment for a value that is estimated, not yet on chain. */
  estimate?: ChartEstimate | null;
  view?: "chart" | "table";
  height?: number;
};

const MARGIN = { top: 12, right: 14, bottom: 26, left: 56 };
const TIME_STEPS = [
  60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000, 3_600_000, 3 * 3_600_000, 6 * 3_600_000, 12 * 3_600_000,
  86_400_000, 2 * 86_400_000, 7 * 86_400_000, 14 * 86_400_000, 30 * 86_400_000,
];
const hourMinute = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
const monthDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const tooltipTime = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" });

/** Marker diameter plus its ring: closer markers would overlap, so only the first is drawn. */
const MARKER_SPACING = 10;
const MAX_MARKER_CANDIDATES = 400;

/**
 * Picks the event markers to draw. Events seconds apart land on the same pixels; drawing every
 * marker there piles them into an unreadable cluster, while the line still shows each step.
 * Every point stays reachable through the keyboard, the tooltip and the table view.
 */
export function thinMarkers<T>(candidates: T[], position: (item: T) => { x: number; y: number }, spacing = MARKER_SPACING): T[] {
  const kept: { item: T; x: number; y: number }[] = [];
  for (const item of candidates) {
    const { x, y } = position(item);
    if (kept.every((other) => Math.hypot(other.x - x, other.y - y) >= spacing)) kept.push({ item, x, y });
  }
  return kept.map((entry) => entry.item);
}

export function niceStep(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  const exponent = Math.floor(Math.log10(raw));
  const base = 10 ** exponent;
  const fraction = raw / base;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  return nice * base;
}

/** Zero-based value ticks: money charts start at zero so areas compare honestly. */
export function valueTicks(max: number, count = 4): number[] {
  const step = niceStep((max > 0 ? max : 1) / count);
  const ticks = [0];
  while (ticks[ticks.length - 1] < max || ticks.length < 2) ticks.push(Number((ticks.length * step).toPrecision(12)));
  return ticks;
}

/** Ticks aligned to local clock boundaries. */
export function timeTicks(start: number, end: number, maxTicks: number): { ticks: number[]; step: number } {
  const span = Math.max(end - start, 1);
  const step = TIME_STEPS.find((candidate) => span / candidate <= maxTicks) ?? TIME_STEPS[TIME_STEPS.length - 1];
  const offset = new Date(start).getTimezoneOffset() * 60_000;
  let tick = Math.ceil((start - offset) / step) * step + offset;
  const ticks: number[] = [];
  while (tick <= end) {
    ticks.push(tick);
    tick += step;
  }
  return { ticks, step };
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

export function TimeSeries({
  title,
  unit,
  points,
  start,
  end,
  tone,
  formatValue,
  emptyMessage,
  holdToEnd = false,
  estimate = null,
  view = "chart",
  height = 188,
}: TimeSeriesProps) {
  const [wrapperRef, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const color = TONE[tone];

  // Every point a reader can land on: the series plus the end of the estimate.
  const targets = useMemo(() => {
    const list: (ChartPoint & { estimated?: boolean })[] = [...points];
    if (estimate) list.push({ ...estimate.to, label: estimate.label, estimated: true });
    return list;
  }, [points, estimate]);

  const geometry = useMemo(() => {
    if (width === 0) return null;
    const innerWidth = Math.max(width - MARGIN.left - MARGIN.right, 10);
    const innerHeight = height - MARGIN.top - MARGIN.bottom;
    const domainEnd = end > start ? end : start + 60_000;
    const values = targets.map((p) => p.v);
    const ticksY = valueTicks(Math.max(0, ...values));
    const yMax = ticksY[ticksY.length - 1] || 1;
    const x = (t: number) => MARGIN.left + ((t - start) / (domainEnd - start)) * innerWidth;
    const y = (v: number) => MARGIN.top + innerHeight - (v / yMax) * innerHeight;
    const { ticks: ticksX, step } = timeTicks(start, domainEnd, Math.max(2, Math.floor(innerWidth / 92)));

    let line = "";
    let area = "";
    if (points.length > 0) {
      line = `M${x(points[0].t)},${y(points[0].v)}`;
      for (const point of points.slice(1)) line += `H${x(point.t)}V${y(point.v)}`;
      if (holdToEnd) line += `H${x(domainEnd)}`;
      const lastX = holdToEnd ? x(domainEnd) : x(points[points.length - 1].t);
      area = `${line}H${lastX}V${y(0)}H${x(points[0].t)}Z`;
    }
    const estimatePath = estimate
      ? `M${x(estimate.from.t)},${y(estimate.from.v)}L${x(estimate.to.t)},${y(estimate.to.v)}`
      : "";
    const labelled = points.filter((point) => point.label);
    const markers =
      labelled.length <= MAX_MARKER_CANDIDATES ? thinMarkers(labelled, (point) => ({ x: x(point.t), y: y(point.v) })) : [];
    return { innerWidth, innerHeight, x, y, yMax, ticksX, ticksY, step, line, area, estimatePath, markers, baseline: y(0) };
  }, [width, height, start, end, points, targets, holdToEnd, estimate]);

  const isEmpty = targets.length === 0;
  const activePoint = active !== null ? targets[active] : null;

  const nearestIndex = (clientX: number, rect: DOMRect) => {
    if (!geometry || targets.length === 0) return null;
    const px = clientX - rect.left;
    let best = 0;
    let bestDistance = Infinity;
    targets.forEach((point, index) => {
      const distance = Math.abs(geometry.x(point.t) - px);
      if (distance < bestDistance) {
        best = index;
        bestDistance = distance;
      }
    });
    return best;
  };

  const onPointerMove = (event: PointerEvent<SVGRectElement>) => {
    const rect = (event.currentTarget.ownerSVGElement ?? event.currentTarget).getBoundingClientRect();
    setActive(nearestIndex(event.clientX, rect));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (targets.length === 0) return;
    const last = targets.length - 1;
    const keys: Record<string, () => number | null> = {
      ArrowRight: () => (active === null ? 0 : Math.min(active + 1, last)),
      ArrowLeft: () => (active === null ? last : Math.max(active - 1, 0)),
      Home: () => 0,
      End: () => last,
      Escape: () => null,
    };
    const next = keys[event.key];
    if (next) {
      event.preventDefault();
      setActive(next());
    }
  };

  const latest = targets[targets.length - 1];
  const summary = isEmpty
    ? `${title}: ${emptyMessage}`
    : `${title}: ${targets.length} point${targets.length === 1 ? "" : "s"}, latest ${formatValue(latest.v)} ${unit}. Use the arrow keys to read each point.`;

  if (view === "table") {
    return (
      <div className="max-h-[220px] overflow-auto rounded-md border border-rule">
        <table className="w-full text-sm tabular-nums">
          <caption className="sr-only">{title}</caption>
          <thead className="sticky top-0 bg-sheet text-left text-meta text-graphite">
            <tr>
              <th className="px-3 py-2 font-medium">Time</th>
              <th className="px-3 py-2 font-medium">Event</th>
              <th className="px-3 py-2 text-right font-medium">{unit}</th>
            </tr>
          </thead>
          <tbody>
            {isEmpty ? (
              <tr>
                <td colSpan={3} className="px-3 py-6 text-center text-graphite">
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              [...targets].reverse().map((point, index) => (
                <tr key={`${point.t}-${index}`} className="border-t border-rule">
                  <td className="px-3 py-1.5 text-graphite">{tooltipTime.format(point.t)}</td>
                  <td className="px-3 py-1.5">{point.label ?? "Carried over from earlier"}</td>
                  <td className="px-3 py-1.5 text-right">{formatValue(point.v)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div
      ref={wrapperRef}
      className="relative outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink"
      style={{ height }}
      role="group"
      aria-label={summary}
      tabIndex={isEmpty ? -1 : 0}
      onKeyDown={onKeyDown}
      onBlur={() => setActive(null)}
    >
      {geometry ? (
        <svg width={width} height={height} className="block overflow-visible" aria-hidden>
          {geometry.ticksY.map((tick) => (
            <g key={`y-${tick}`}>
              <line x1={MARGIN.left} x2={width - MARGIN.right} y1={geometry.y(tick)} y2={geometry.y(tick)} stroke="var(--rule)" strokeWidth={1} shapeRendering="crispEdges" />
              <text x={MARGIN.left - 8} y={geometry.y(tick)} dy="0.32em" textAnchor="end" className="fill-graphite text-[11px] tabular-nums">
                {formatChartTick(tick, geometry.yMax)}
              </text>
            </g>
          ))}
          {geometry.ticksX.map((tick) => (
            <text key={`x-${tick}`} x={geometry.x(tick)} y={height - 6} textAnchor="middle" className="fill-graphite text-[11px] tabular-nums">
              {geometry.step < 86_400_000 ? hourMinute.format(tick) : monthDay.format(tick)}
            </text>
          ))}

          {!isEmpty ? (
            <>
              {geometry.area ? <path d={geometry.area} fill={color} fillOpacity={0.1} /> : null}
              {geometry.line ? (
                <path d={geometry.line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              ) : null}
              {geometry.estimatePath ? (
                <path d={geometry.estimatePath} fill="none" stroke={color} strokeWidth={2} strokeDasharray="4 4" strokeLinecap="round" />
              ) : null}
              {geometry.markers.map((point, index) => (
                <circle key={`m-${point.t}-${index}`} cx={geometry.x(point.t)} cy={geometry.y(point.v)} r={4} fill={color} stroke="var(--sheet)" strokeWidth={2} />
              ))}
              {activePoint ? (
                <>
                  <line
                    x1={geometry.x(activePoint.t)}
                    x2={geometry.x(activePoint.t)}
                    y1={MARGIN.top}
                    y2={geometry.baseline}
                    stroke="var(--ink)"
                    strokeOpacity={0.35}
                    strokeWidth={1}
                    shapeRendering="crispEdges"
                  />
                  <circle cx={geometry.x(activePoint.t)} cy={geometry.y(activePoint.v)} r={5} fill={color} stroke="var(--sheet)" strokeWidth={2} />
                </>
              ) : null}
            </>
          ) : null}

          <rect
            x={MARGIN.left}
            y={MARGIN.top}
            width={geometry.innerWidth}
            height={geometry.innerHeight}
            fill="transparent"
            onPointerMove={onPointerMove}
            onPointerLeave={() => setActive(null)}
          />
        </svg>
      ) : null}

      {isEmpty ? (
        <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-graphite">{emptyMessage}</p>
      ) : null}

      {activePoint && geometry ? (
        <div
          className="pointer-events-none absolute z-10 w-max max-w-[220px] rounded-md border border-rule bg-sheet px-3 py-2 shadow-[0_8px_24px_-12px_rgb(23_32_28/0.35)]"
          style={{
            left: Math.min(Math.max(geometry.x(activePoint.t) - 90, 0), Math.max(width - 200, 0)),
            top: Math.max(geometry.y(activePoint.v) - 70, 0),
          }}
        >
          <p className="flex items-center gap-2 text-sm font-semibold text-ink tabular-nums">
            <span aria-hidden className="inline-block h-0.5 w-3 rounded-full" style={{ background: color }} />
            {formatValue(activePoint.v)} {unit}
          </p>
          <p className="mt-0.5 text-meta text-graphite">
            {activePoint.label ?? "Carried over from earlier"}
            <br />
            {tooltipTime.format(activePoint.t)}
          </p>
        </div>
      ) : null}

      <p className="sr-only" aria-live="polite">
        {activePoint ? `${formatValue(activePoint.v)} ${unit}, ${activePoint.label ?? "carried over"}, ${tooltipTime.format(activePoint.t)}` : ""}
      </p>
    </div>
  );
}

export function ChartFrame({ title, description, children, className }: { title: string; description?: string; children: React.ReactNode; className?: string }) {
  return (
    <figure className={cn("min-w-0", className)}>
      <figcaption className="mb-3">
        <span className="block text-[15px] font-medium text-ink">{title}</span>
        {description ? <span className="mt-0.5 block text-meta text-graphite">{description}</span> : null}
      </figcaption>
      {children}
    </figure>
  );
}
