import { DateTime } from "luxon";
import { useId, useState, type KeyboardEvent } from "react";
import { tv } from "../../../foundations/variants";
import { ChartTooltip, useChartTooltip } from "../ChartTooltip";

const chart = tv({
  slots: {
    root: "paper-stacked-bar-chart grid min-w-0 gap-2",
    drawing: "paper-stacked-bar-chart__drawing grid pt-2",
    row: "flex items-start",
    gutter: "relative w-10 flex-none self-stretch",
    plot: "paper-stacked-bar-chart__plot block h-auto min-w-0 flex-1 overflow-visible",
    dates: "relative h-5 ms-10",
    grid: "stroke-rule-subtle stroke-hairline",
    axis: "paper-stacked-bar-chart__axis absolute whitespace-nowrap font-body text-2xs leading-none text-muted tabular-nums",
    day: "paper-stacked-bar-chart__day group/day outline-none",
    totalHalo: "pointer-events-none fill-none stroke-paper stroke-halo",
    total: "paper-stacked-bar-chart__total pointer-events-none fill-none stroke-ink stroke-ring",
    hover: "fill-transparent group-data-active/day:fill-rule-subtle group-focus-visible/day:stroke-ink group-focus-visible/day:stroke-ring",
    legend: "paper-stacked-bar-chart__legend m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-fine text-muted",
    legendItem: "inline-flex items-center gap-1.5",
    swatch: "inline-block size-3 flex-none forced-colors:forced-color-adjust-none",
    totalSwatch: "inline-block h-0.5 w-3 flex-none bg-ink forced-colors:forced-color-adjust-none",
    tipDate: "m-0 font-semibold",
    tipSummary: "m-0 text-paper/75",
    tipList: "m-0 mt-1 grid list-none gap-0.5 border-t border-paper/40 pt-1 ps-0",
    tipItem: "flex items-center gap-1.5",
    tipValue: "ms-auto ps-4",
  },
});

const slots = chart();
const number = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const thousands = (value: number) => (value >= 1000 ? `${number.format(value / 1000)}k` : number.format(value));

export interface StackedBarChartSeries {
  readonly id: string;
  readonly label: string;
  /** A CSS colour, such as `var(--color-activity-reading)`. */
  readonly color: string;
}

export interface StackedBarChartDay {
  /** An ISO date. Days outside `start` to `end` are ignored. */
  readonly date: string;
  /** Points per series id. Missing series count as 0. */
  readonly values: Readonly<Record<string, number>>;
}

export interface StackedBarChartProps {
  /** One bar per interval. Supply values on the interval's first date. */
  readonly interval?: "day" | "month" | "year";
  /** Render just this drawing when the parent hides the chart at the other breakpoint. */
  readonly layout?: Geometry["name"];
  /** First ISO date of the range. */
  readonly start: string;
  /** Last ISO date of the range, inclusive. */
  readonly end: string;
  readonly days: readonly StackedBarChartDay[];
  /** Stacked from the bottom in this order. The legend lists those with points. */
  readonly series: readonly StackedBarChartSeries[];
  /** Draws the cumulative total as a line on its own right axis. */
  readonly runningTotal?: boolean;
  /** The chart's accessible name. */
  readonly label: string;
  /** A text summary for assistive technology, such as the total and the best day. */
  readonly description?: string;
}

interface Slot {
  readonly date: DateTime;
  readonly label: string;
  readonly values: Readonly<Record<string, number>>;
  readonly total: number;
  readonly running: number;
}

/** The plot's viewBox. Axis labels are HTML around it, so they keep their size while the plot scales. */
interface Geometry {
  readonly name: "desktop" | "phone";
  readonly width: number;
  readonly height: number;
  readonly dayStep: number;
  readonly monthStep: number;
}

/** In viewBox units: a two-week range keeps its full bars, and a lone first day stays one bar wide. */
const MAX_BAR_WIDTH = 48;
const GEOMETRIES: readonly Geometry[] = [
  { name: "desktop", width: 880, height: 200, dayStep: 3, monthStep: 1 },
  { name: "phone", width: 280, height: 150, dayStep: 7, monthStep: 2 },
];
const percent = (value: number, whole: number) => `${((100 * value) / whole).toFixed(2)}%`;

const STEPS = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];

function roundMaximum(value: number) {
  if (value <= 0) return 10;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  return STEPS.map((step) => step * magnitude).find((candidate) => candidate >= value) ?? 10 * magnitude;
}

function positiveSeries(slot: Slot, series: readonly StackedBarChartSeries[]) {
  return series.flatMap((item) => {
    const value = slot.values[item.id];
    return value !== undefined && value > 0 ? [{ item, value }] : [];
  });
}

/** The day's accessible name, which its tooltip shows laid out. */
function dayLabel(slot: Slot, series: readonly StackedBarChartSeries[], runningTotal: boolean) {
  const parts = positiveSeries(slot, series).map(({ item, value }) => `${item.label} ${number.format(value)}`);
  return [
    `${slot.label}: ${number.format(slot.total)} points`,
    runningTotal ? `, ${number.format(slot.running)} in total` : "",
    parts.length ? ` (${parts.join(", ")})` : "",
  ].join("");
}

function DayTooltip({ slot, series, runningTotal }: {
  readonly slot: Slot;
  readonly series: readonly StackedBarChartSeries[];
  readonly runningTotal: boolean;
}) {
  const parts = positiveSeries(slot, series);
  return (
    <>
      <p className={slots.tipDate()}>{slot.label}</p>
      <p className={slots.tipSummary()}>
        {number.format(slot.total)} points{runningTotal ? ` · ${number.format(slot.running)} in total` : null}
      </p>
      {parts.length ? (
        <ul className={slots.tipList()}>
          {parts.map(({ item, value }) => (
            <li key={item.id} className={slots.tipItem()}>
              <span className={slots.swatch({ className: "border border-paper" })} style={{ background: item.color }} />
              {item.label}
              <span className={slots.tipValue()}>{number.format(value)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

/**
 * Points per day, month or year, stacked by series, with an optional running-total line. It renders on the
 * server. By default the tablet breakpoint switches between desktop and phone drawings. Each interval is
 * named for assistive technology and shows a tooltip on hover, tap and focus. The intervals share one tab stop,
 * starting at the latest interval with points. The arrow keys, Home and End move between intervals.
 */
export function StackedBarChart({
  start,
  end,
  days,
  series,
  runningTotal = false,
  interval = "day",
  layout,
  label,
  description,
}: StackedBarChartProps) {
  const descriptionId = useId();
  const first = DateTime.fromISO(start, { zone: "utc" }).startOf(interval);
  const last = DateTime.fromISO(end, { zone: "utc" }).startOf(interval);
  const count = Math.max(0, Math.round(last.diff(first, interval).get(interval)) + 1);
  const dateFormat = { day: "d LLL yyyy", month: "LLL yyyy", year: "yyyy" }[interval];
  const byDate = new Map(days.map((day) => [day.date, day.values]));

  let running = 0;
  const slotsByDay: Slot[] = Array.from({ length: count }, (_, index) => {
    const date = first.plus({ [interval]: index });
    const values = byDate.get(date.toISODate() ?? "") ?? {};
    const total = series.reduce((sum, item) => sum + (values[item.id] ?? 0), 0);
    // oxlint-disable-next-line hooks-compat/immutability -- Array.from invokes this callback synchronously; running is local to this render.
    running += total;
    return { date, label: date.toFormat(dateFormat, { locale: "en-GB" }), values, total, running };
  });
  // The tooltip points at the top of the day's bar; a day without points has only its full-height slot.
  const tooltip = useChartTooltip<Slot>((day) => day.querySelector("rect:last-of-type") ?? day);
  const latest = slotsByDay.map((slot) => slot.total > 0).lastIndexOf(true);
  const [current, setCurrent] = useState<number | null>(null);
  const focusable = current ?? (latest === -1 ? count - 1 : latest);
  const present = series.filter((item) => slotsByDay.some((slot) => (slot.values[item.id] ?? 0) > 0));
  const scale = {
    points: roundMaximum(Math.max(0, ...slotsByDay.map((slot) => slot.total))),
    total: roundMaximum(running),
  };

  return (
    <div className={slots.root()} role="group" aria-label={label} aria-describedby={description ? descriptionId : undefined}>
      {GEOMETRIES.filter((geometry) => !layout || geometry.name === layout).map((geometry) => (
        <Drawing
          key={geometry.name}
          geometry={geometry}
          interval={interval}
          days={slotsByDay}
          series={series}
          scale={scale}
          runningTotal={runningTotal}
          focusable={focusable}
          onFocusDay={setCurrent}
          active={tooltip.active?.value.date}
          targetProps={tooltip.targetProps}
        />
      ))}
      <ChartTooltip tooltip={tooltip}>
        {tooltip.active ? <DayTooltip slot={tooltip.active.value} series={series} runningTotal={runningTotal} /> : null}
      </ChartTooltip>
      <ul className={slots.legend()}>
        {present.map((item) => (
          <li key={item.id} className={slots.legendItem()}>
            <span className={slots.swatch()} style={{ background: item.color }} />
            {item.label}
          </li>
        ))}
        {runningTotal ? (
          <li className={slots.legendItem()}>
            <span className={slots.totalSwatch()} />
            Running total
          </li>
        ) : null}
      </ul>
      {description ? <p id={descriptionId} hidden>{description}</p> : null}
    </div>
  );
}

function Drawing({
  geometry,
  interval,
  days,
  series,
  scale,
  runningTotal,
  focusable,
  onFocusDay,
  active,
  targetProps,
}: {
  readonly geometry: Geometry;
  readonly interval: StackedBarChartProps["interval"];
  readonly days: readonly Slot[];
  readonly series: readonly StackedBarChartSeries[];
  readonly scale: { readonly points: number; readonly total: number };
  readonly runningTotal: boolean;
  /** The day that takes the chart's one tab stop. */
  readonly focusable: number;
  readonly onFocusDay: (index: number) => void;
  /** The day the tooltip describes, marked with a band. */
  readonly active: DateTime | undefined;
  readonly targetProps: ReturnType<typeof useChartTooltip<Slot>>["targetProps"];
}) {
  const { width, height, dayStep, monthStep } = geometry;
  const slotWidth = width / Math.max(days.length, 1);
  // A short range, such as a contest's first day, keeps bars bar-shaped instead of filling the plot.
  const barWidth = Math.min(Math.max(slotWidth * 0.76, 0.8), MAX_BAR_WIDTH);
  const y = (value: number, max: number) => height - (height * value) / max;
  const short = days.length <= 45;
  const yearlyTicks = interval === "year" || (interval === "month" && days.length > 12);
  const tickFormat = yearlyTicks ? "yyyy" : interval === "month" || !short ? "LLL" : "d LLL";
  const tickStep = interval === "year" ? Math.ceil(days.length / 6) : 12 * Math.ceil(days.length / (12 * 12));
  const path = days
    .map((day, index) => `${index ? "L" : "M"}${((index + 0.5) * slotWidth).toFixed(2)},${y(day.running, scale.total).toFixed(2)}`)
    .join("");
  const fractions = [0, 0.5, 1];
  const moveFocus = (event: KeyboardEvent<SVGSVGElement>) => {
    const target = { ArrowLeft: focusable - 1, ArrowRight: focusable + 1, Home: 0, End: days.length - 1 }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    event.currentTarget.querySelectorAll<SVGGElement>("[data-day]")[Math.max(0, Math.min(days.length - 1, target))]?.focus();
  };

  return (
    <div
      className={slots.drawing({
        className: `paper-stacked-bar-chart__drawing--${geometry.name} ${geometry.name === "desktop" ? "max-tablet:hidden" : "tablet:hidden"}`,
      })}
    >
      <div className={slots.row()}>
        <div className={slots.gutter()}>
          {fractions.map((fraction) => (
            <span
              key={fraction}
              className={slots.axis({ className: "paper-stacked-bar-chart__axis--points end-1 -translate-y-1/2" })}
              style={{ top: percent(height - height * fraction, height) }}
            >
              {number.format(scale.points * fraction)}
            </span>
          ))}
        </div>
        <svg
          className={slots.plot({ className: `paper-stacked-bar-chart__plot--${geometry.name}` })}
          viewBox={`0 0 ${width} ${height}`}
          onKeyDown={moveFocus}
        >
          {fractions.map((fraction) => {
            const lineY = height - height * fraction;
            return <line key={fraction} className={slots.grid()} x1={0} x2={width} y1={lineY} y2={lineY} vectorEffect="non-scaling-stroke" />;
          })}
          {days.map((day, index) => {
            const x = index * slotWidth;
            let stackTop = height;
            const tipProps = targetProps(day);
            return (
              <g
                key={index}
                className={slots.day()}
                data-day=""
                data-active={active?.equals(day.date) ? "" : undefined}
                role="img"
                aria-label={dayLabel(day, series, runningTotal)}
                tabIndex={index === focusable ? 0 : -1}
                {...tipProps}
                onFocus={(event) => {
                  onFocusDay(index);
                  tipProps.onFocus(event);
                }}
              >
                <rect className={slots.hover()} x={x} y={0} width={slotWidth} height={height} vectorEffect="non-scaling-stroke" />
                {series.map((item) => {
                  const value = day.values[item.id] ?? 0;
                  if (value <= 0) return null;
                  const barHeight = (height * value) / scale.points;
                  stackTop -= barHeight;
                  return (
                    <rect
                      key={item.id}
                      data-series={item.id}
                      x={(x + (slotWidth - barWidth) / 2).toFixed(2)}
                      y={stackTop.toFixed(2)}
                      width={barWidth.toFixed(2)}
                      height={barHeight.toFixed(2)}
                      style={{ fill: item.color }}
                    />
                  );
                })}
              </g>
            );
          })}
          {interval === "year" && slotWidth >= 36 ? days.map((day, index) => (
            <text
              key={day.label}
              x={(index + 0.5) * slotWidth}
              y={y(day.total, scale.points) - 4}
              textAnchor="middle"
              aria-hidden="true"
              className="pointer-events-none fill-ink text-2xs tabular-nums"
            >{thousands(day.total)}</text>
          )) : null}
          {runningTotal ? (
            <>
              <path className={slots.totalHalo()} d={path} vectorEffect="non-scaling-stroke" />
              <path className={slots.total()} d={path} vectorEffect="non-scaling-stroke" />
            </>
          ) : null}
        </svg>
        <div className={slots.gutter({ className: runningTotal ? undefined : "w-2" })}>
          {runningTotal
            ? fractions.map((fraction) => (
                <span
                  key={fraction}
                  className={slots.axis({ className: "paper-stacked-bar-chart__axis--total start-1 -translate-y-1/2" })}
                  style={{ top: percent(height - height * fraction, height) }}
                >
                  {thousands(scale.total * fraction)}
                </span>
              ))
            : null}
        </div>
      </div>
      <div className={slots.dates({ className: runningTotal ? "me-10" : "me-2" })}>
        {days.map((day, index) => {
          const tick = yearlyTicks ? index % tickStep === 0
            : interval === "month" || (short ? index % dayStep === 0 : day.date.day === 1 && (day.date.month - 1) % monthStep === 0);
          if (!tick) return null;
          return (
            <span
              key={index}
              className={slots.axis({ className: "paper-stacked-bar-chart__axis--date top-1" })}
              style={{ left: percent((index + (interval !== "day" ? 0.5 : 0)) * slotWidth, width), transform: interval !== "day" ? "translateX(-50%)" : undefined }}
            >
              {day.date.toFormat(tickFormat, { locale: "en-GB" })}
            </span>
          );
        })}
      </div>
    </div>
  );
}
