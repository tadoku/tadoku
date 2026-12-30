import { DateTime, Interval } from "luxon";
import { useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { focusRing } from "../../foundations/recipes";
import { tv } from "../../foundations/variants";
import { renderNavigationLink, type NavigationLinkRenderer } from "../navigation/navigation";
import { ChartTooltip, useChartTooltip } from "./ChartTooltip";

const heatmap = tv({
  slots: {
    scroller: "paper-heatmap__scroller max-w-full overflow-x-auto overscroll-x-contain pb-3 pt-6",
    frame: "paper-heatmap__frame relative flex w-full min-w-heatmap items-start",
    weekdays: "paper-heatmap__weekdays sticky start-0 z-lift shrink-0 grow-0 self-stretch",
    chart: "paper-heatmap relative block h-auto min-w-0 max-w-none flex-1 overflow-visible",
    axis: "paper-heatmap__axis-label absolute whitespace-nowrap font-body text-2xs leading-none text-ink",
    // Pinned to the visible width, so it stays under the calendar's right edge while the weeks scroll.
    legend: "sticky start-0 mt-2 w-full",
    cell: [
      "paper-heatmap__cell focus:stroke-ink focus:stroke-ring focus:outline-none hover:stroke-ink hover:stroke-ring",
      "group-focus/day:stroke-ink group-focus/day:stroke-ring group-hover/day:stroke-ink group-hover/day:stroke-ring",
      "forced-colors:stroke-forced-ink forced-colors:stroke-hairline",
    ],
    link: "paper-heatmap__link group/day focus:outline-none",
  },
  variants: {
    surface: { paper: { weekdays: "bg-paper" }, canvas: { weekdays: "bg-canvas" } },
  },
  defaultVariants: { surface: "paper" },
});

const slots = heatmap();

const heatLegend = tv({
  slots: {
    root: "paper-heatmap__legend m-0 flex items-center justify-end gap-1 text-fine leading-none text-muted",
    swatch: "paper-heatmap__legend-swatch inline-block size-2.5 flex-none forced-colors:forced-color-adjust-none",
  },
});

const legendSlots = heatLegend();

/** Each heat level's background, for swatches and HTML cells. */
export const levelBackgrounds = {
  "0": "bg-heat-0",
  "1": "bg-heat-1",
  "2": "bg-heat-2",
  "3": "bg-heat-3",
  "4": "bg-heat-4",
} as const;

const levelFills = {
  "0": "fill-heat-0",
  "1": "fill-heat-1",
  "2": "fill-heat-2",
  "3": "fill-heat-3",
  "4": "fill-heat-4",
} as const;

function cellClassName(level: string | undefined, future: boolean) {
  const fill = level && level in levelFills ? levelFills[level as keyof typeof levelFills] : "fill-transparent";
  return slots.cell({ className: future ? "fill-heat-future" : fill });
}

export interface HeatmapChartDatum {
  readonly date: string;
  readonly value: number;
  readonly tooltip?: string;
}

export interface HeatmapChartProps {
  readonly data: readonly HeatmapChartDatum[];
  readonly year: number;
  readonly id: string;
  /** Makes each day in `data` a link, including one whose value is 0, for example to that day's records. */
  readonly getHref?: (date: string) => string;
  /** Renders each day's link with the application router; forward every prop to the final anchor. */
  readonly renderLink?: NavigationLinkRenderer;
  /** A touch tap anywhere in the grid can offer larger targets for its days, in date order. */
  readonly onDayTap?: (dates: readonly string[], date?: string) => void;
  /** The current ISO day; later days are drawn as not yet happened rather than as empty. */
  readonly today?: string;
  /** The surface behind the chart, which the pinned weekday labels repeat. */
  readonly surface?: "paper" | "canvas";
  /**
   * The year keeps a readable width and scrolls sideways when its container is narrower. Set this when the parent
   * supplies that scrolling region; otherwise the chart renders its own, named after the year.
   */
  readonly scrolls?: boolean;
}

interface CalendarCell {
  readonly date: DateTime;
  readonly value: number;
  readonly tooltip?: string;
  /** The day has a datum, so it links even when its value is 0. */
  readonly logged: boolean;
}

const CELL_WIDTH = 10;
const CELL_HEIGHT = 10;
const CELL_GAP = 3;
const OFFSET = { x: 30, y: 15 } as const;

const percent = (value: number, whole: number) => `${((100 * value) / whole).toFixed(2)}%`;

const WEEKDAYS = ["Mon", undefined, "Wed", undefined, "Fri", undefined, "Sun"] as const;

// Fixed points-per-day bins keep a record day from recolouring earlier activity.
export const LEVELS = [
  { level: "0", lowerBound: 0, name: "0 points a day" },
  { level: "1", lowerBound: 0, name: "Under 30 points a day" },
  { level: "2", lowerBound: 30, name: "30–99 points a day" },
  { level: "3", lowerBound: 100, name: "100–299 points a day" },
  { level: "4", lowerBound: 300, name: "300 or more points a day" },
] as const;

/**
 * The heatmaps' legend: Less, a swatch per level, More. Each swatch is named with its exact range, which the chart's
 * tooltip also shows on hover; a day's own tooltip gives its exact points.
 */
export function HeatLegend({ tooltip, className }: {
  readonly tooltip: ReturnType<typeof useChartTooltip<string>>;
  readonly className?: string;
}) {
  return (
    <p className={legendSlots.root({ className })}>
      <span className="me-0.5">Less</span>
      {LEVELS.map(({ level, name }) => (
        <span
          key={level}
          role="img"
          aria-label={name}
          className={legendSlots.swatch({ className: levelBackgrounds[level] })}
          {...tooltip.targetProps(name)}
        />
      ))}
      <span className="ms-0.5">More</span>
    </p>
  );
}

/** A tap in the gutter between days lands on the grid itself. */
function tappedDate(event: MouseEvent) {
  const target = event.target instanceof Element ? event.target : null;
  const date = target?.getAttribute("data-date") ?? target?.getAttribute("data-day");
  if (date) return date;

  let nearest: string | undefined;
  let distance = Infinity;
  for (const cell of event.currentTarget.querySelectorAll<HTMLElement | SVGElement>("[data-date]")) {
    const { left, top, width, height } = cell.getBoundingClientRect();
    const gap = Math.hypot(event.clientX - left - width / 2, event.clientY - top - height / 2);
    if (gap < distance) {
      distance = gap;
      nearest = cell.dataset.date;
    }
  }
  return nearest;
}

/** Both maps navigate in date order, even when the DOM groups days by weekday. */
export function useHeatmapNavigation(dates: readonly string[], onDayTap: HeatmapChartProps["onDayTap"], closeTooltip: () => void) {
  const touch = useRef(false);
  const [current, setCurrent] = useState<string>();
  const active = current && dates.includes(current) ? current : dates[dates.length - 1];

  function moveFocus(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const index = active === undefined ? -1 : dates.indexOf(active);
    const target = {
      ArrowLeft: index - 1, ArrowUp: index - 1,
      ArrowRight: index + 1, ArrowDown: index + 1,
      Home: 0, End: dates.length - 1,
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    const date = dates[target];
    if (date) event.currentTarget.querySelector<HTMLElement | SVGElement>(`[data-day="${date}"]`)?.focus();
  }

  return {
    gridProps: {
      onKeyDown: moveFocus,
      onPointerDownCapture: (event: PointerEvent) => {
        touch.current = event.pointerType === "touch";
      },
      // Wait for a click so a swipe still scrolls. Keyboard activation has no click count.
      onClickCapture: (event: MouseEvent) => {
        if (!onDayTap || !touch.current || !event.detail || !dates.length) return;
        event.preventDefault();
        event.stopPropagation();
        closeTooltip();
        onDayTap(dates, tappedDate(event));
      },
    },
    dayProps: (date: string) => ({
      "data-day": date,
      tabIndex: date === active ? 0 : -1,
      onFocusCapture: () => setCurrent(date),
    }),
  };
}

/**
 * Tadoku's compact annual activity calendar. The geometry and interaction
 * follow the original ui HeatmapChart so existing consumers can pass the
 * same dated activity records without reshaping them into a generic matrix.
 */
export function HeatmapChart({ id, data, year, getHref, renderLink, onDayTap, today, surface = "paper", scrolls = false }: HeatmapChartProps) {
  const tooltip = useChartTooltip<string>();
  const variant = heatmap({ surface });
  const start = DateTime.fromObject({ year, month: 1, day: 1 });
  const end = DateTime.fromObject({ year, month: 12, day: 31 });
  const values = new Map<string, number>();
  const tooltips = new Map<string, string>();

  for (const datum of data) {
    if (today && datum.date > today) continue;
    values.set(datum.date, datum.value);
    if (datum.tooltip) tooltips.set(datum.date, datum.tooltip);
  }

  const dates = Interval.fromDateTimes(start, end.endOf("day"))
    .splitBy({ day: 1 })
    .map((interval) => interval.start);
  const columns: (CalendarCell | undefined)[][] = [];

  const focusable: string[] = [];
  let columnIndex = 0;
  for (const date of dates) {
    if (date === null) continue;
    const isoDate = date.toISODate();
    if (isoDate === null) continue;

    const logged = values.has(isoDate);
    if (logged && (getHref || tooltips.has(isoDate))) focusable.push(isoDate);
    const column = (columns[columnIndex] ??= Array.from({ length: 7 }));
    column[date.weekday - 1] = {
      date,
      value: values.get(isoDate) ?? 0,
      tooltip: tooltips.get(isoDate),
      logged,
    };
    if (date.weekday === 7) columnIndex += 1;
  }

  const { gridProps, dayProps } = useHeatmapNavigation(focusable, onDayTap, tooltip.close);
  const weekCount = columns.length;
  let lastMonth = 0;
  const months = columns.map((column) => {
    const shouldRender = column
      .filter((cell): cell is CalendarCell => cell !== undefined)
      .some((cell) => cell.date.month > lastMonth);
    if (!shouldRender) return undefined;

    lastMonth += 1;
    return DateTime.fromObject({ month: lastMonth }, { locale: "en-US" }).toFormat("LLL");
  });

  const titleId = `paper-heatmap-title-${id}`;
  const width =
    weekCount * CELL_WIDTH +
    (weekCount - 1) * CELL_GAP +
    OFFSET.x +
    10;
  const height = 7 * CELL_HEIGHT + 6 * CELL_GAP + OFFSET.y;

  const chart = (
    <>
      {/* Labels are HTML placed in proportion to the calendar, so they keep their size while the cells scale. The
          weekday gutter is pinned while a narrow container scrolls the weeks sideways; month labels pass under it.
          */}
      <div className={variant.frame()}>
        <div className={variant.weekdays()} style={{ flexBasis: percent(OFFSET.x, width) }} aria-hidden="true">
          {WEEKDAYS.map((label, row) => label ? (
            <span
              key={label}
              className={slots.axis({ className: "end-1" })}
              style={{ top: percent(OFFSET.y + CELL_HEIGHT * row + CELL_GAP * row, height) }}
            >
              {label}
            </span>
          ) : null)}
        </div>
        {months.map((label, column) => label ? (
          <span
            key={label}
            className={slots.axis({ className: "paper-heatmap__month top-0" })}
            style={{ left: percent(OFFSET.x + CELL_WIDTH * column + CELL_GAP * column, width) }}
            aria-hidden="true"
          >
            {label}
          </span>
        ) : null)}
      <svg
        width={width - OFFSET.x}
        height={height}
        viewBox={`${OFFSET.x} 0 ${width - OFFSET.x} ${height}`}
        className={slots.chart()}
        // A group, not an image: active days are links that assistive technology must reach.
        role="group"
        aria-labelledby={titleId}
        data-year={year}
        {...gridProps}
      >
        <title id={titleId}>{`Daily activity for ${year}`}</title>
        {columns.map((column, columnPosition) =>
          column.map((cell, rowPosition) => (
            <Cell
              key={`${columnPosition}-${rowPosition}`}
              cell={cell}
              dayProps={dayProps}
              targetProps={tooltip.targetProps}
              getHref={getHref}
              renderLink={renderLink}
              today={today}
              column={columnPosition}
              row={rowPosition}
            />
          )),
        )}
      </svg>
      </div>
      <ChartTooltip tooltip={tooltip}>{tooltip.active?.value}</ChartTooltip>
      <HeatLegend tooltip={tooltip} className={slots.legend()} />
    </>
  );

  if (scrolls) return chart;
  return (
    <div className={focusRing({ className: slots.scroller() })} role="region" aria-labelledby={titleId} tabIndex={focusable.length ? undefined : 0}>
      {chart}
    </div>
  );
}

function Cell({
  cell,
  dayProps,
  targetProps,
  getHref,
  renderLink,
  today,
  row,
  column,
}: {
  readonly cell: CalendarCell | undefined;
  readonly dayProps: ReturnType<typeof useHeatmapNavigation>["dayProps"];
  readonly targetProps: ReturnType<typeof useChartTooltip<string>>["targetProps"];
  readonly getHref: ((date: string) => string) | undefined;
  readonly renderLink: NavigationLinkRenderer | undefined;
  readonly today: string | undefined;
  readonly row: number;
  readonly column: number;
}) {
  const x = OFFSET.x + CELL_WIDTH * column + CELL_GAP * column;
  const y = OFFSET.y + CELL_HEIGHT * row + CELL_GAP * row;
  const isoDate = cell?.date.toISODate() ?? undefined;
  const tooltip = cell?.logged ? cell.tooltip : undefined;
  const level = getCellDepth(cell?.value);
  const href = cell?.logged && isoDate ? getHref?.(isoDate) : undefined;
  const future = Boolean(today && isoDate && isoDate > today);
  const label = cell ? (future ? `${isoDate}: not yet` : (cell.tooltip ?? `${isoDate}: ${cell.value}`)) : undefined;
  const focusProps = {
    "aria-label": label,
    ...(tooltip ? targetProps(tooltip) : {}),
    ...(isoDate && (href || tooltip) ? dayProps(isoDate) : {}),
  };

  const shape = (
    <rect
      width={CELL_WIDTH}
      height={CELL_HEIGHT}
      x={x}
      y={y}
      className={cellClassName(level, future)}
      shapeRendering="crispEdges"
      data-level={level}
      data-future={future ? "" : undefined}
      data-today={today && isoDate === today ? "" : undefined}
      data-date={isoDate}
      data-value={cell?.value}
      aria-hidden={!cell?.logged || href ? true : undefined}
      role={cell && !href ? "graphics-symbol" : undefined}
      {...(href ? {} : focusProps)}
    />
  );
  return href ? renderNavigationLink(renderLink, { href, className: slots.link(), ...focusProps, children: shape }) : shape;
}

export function getCellDepth(value: number | undefined): "empty" | (typeof LEVELS)[number]["level"] {
  if (value === undefined) return "empty";

  // Bins follow the one-decimal precision scores are displayed with.
  const rounded = Math.round(value * 10) / 10;
  if (rounded === 0) return "0";
  return [...LEVELS].reverse().find((bin) => bin.level !== "0" && rounded >= bin.lowerBound)?.level ?? "0";
}
