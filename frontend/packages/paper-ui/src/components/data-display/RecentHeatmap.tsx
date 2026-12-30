import { DateTime } from "luxon";
import { tv } from "../../foundations/variants";
import { renderNavigationLink, type NavigationLinkRenderer } from "../navigation/navigation";
import { ChartTooltip, useChartTooltip } from "./ChartTooltip";
import { getCellDepth, HeatLegend, levelBackgrounds, useHeatmapNavigation, type HeatmapChartDatum, type HeatmapChartProps } from "./HeatmapChart";

const recentHeatmap = tv({
  slots: {
    root: "paper-recent-heatmap grid min-w-0 gap-1",
    month: "paper-recent-heatmap__month min-w-0 overflow-visible whitespace-nowrap text-fine leading-150 text-muted",
    weekday: "paper-recent-heatmap__weekday pe-2 text-end text-fine leading-none text-muted self-center",
    cell: [
      "paper-recent-heatmap__cell block aspect-square min-w-0 hover:outline-solid hover:outline-ring hover:outline-offset-ring hover:outline-ink",
      "forced-colors:forced-color-adjust-none forced-colors:focus-visible:outline-forced-highlight",
    ],
  },
});

const slots = recentHeatmap();

const WEEKDAYS = ["Mon", undefined, "Wed", undefined, "Fri", undefined, "Sun"] as const;

export interface RecentHeatmapProps {
  readonly data: readonly HeatmapChartDatum[];
  /** The current ISO day, the map's last. Later days in its week are left blank. */
  readonly today: string;
  /** How many weeks, Monday to Sunday, the map shows up to and including today's. */
  readonly weeks: number;
  /** Makes each day in `data` a link, for example to that day's records. */
  readonly getHref?: (date: string) => string;
  /** Renders each day's link with the application router; forward every prop to the final anchor. */
  readonly renderLink?: NavigationLinkRenderer;
  readonly onDayTap?: HeatmapChartProps["onDayTap"];
  readonly className?: string;
}

/**
 * The last few weeks of daily activity in the annual calendar's colours and legend, with cells that grow to fill the
 * container's width, for places too narrow or too short-lived for a whole year.
 */
export function RecentHeatmap({ data, today, weeks, getHref, renderLink, onDayTap, className }: RecentHeatmapProps) {
  const tooltip = useChartTooltip<string>();
  const values = new Map(data.map((datum) => [datum.date, datum]));
  const start = DateTime.fromISO(today, { zone: "utc" }).startOf("week").minus({ weeks: weeks - 1 });
  const columns = Array.from({ length: weeks }, (_, week) =>
    Array.from({ length: 7 }, (_, day) => start.plus({ weeks: week, days: day }).toISODate()!),
  );
  const dates = columns.flat().filter((date) => date <= today && values.has(date));
  const { gridProps, dayProps } = useHeatmapNavigation(dates, onDayTap, tooltip.close);
  // A month is named over the week holding its first day, and the first week names its month unless a new one
  // starts within the next two weeks, where the labels would collide.
  const months = columns.map((column, index) => {
    const first = column.find((date) => date.endsWith("-01"));
    if (first) return DateTime.fromISO(first).toFormat("LLL", { locale: "en-US" });
    if (index === 0 && !columns.slice(1, 3).flat().some((date) => date.endsWith("-01"))) {
      return start.toFormat("LLL", { locale: "en-US" });
    }
    return undefined;
  });

  return (
    <div className={className}>
      <div
        className={slots.root()}
        role="group"
        {...gridProps}
        aria-label={`Daily activity for the past ${weeks} weeks`}
        style={{ gridTemplateColumns: `auto repeat(${weeks}, minmax(0, 1fr))` }}
      >
        <span aria-hidden="true" />
        {months.map((label, index) => (
          <span key={index} className={slots.month()} aria-hidden="true">{label}</span>
        ))}
        {WEEKDAYS.map((weekday, row) => [
          <span key={`weekday-${row}`} className={slots.weekday()} aria-hidden="true">{weekday}</span>,
          ...columns.map((column) => {
            const date = column[row];
            // Days after today keep their place in the week but draw nothing, so the map ends on today.
            if (date === undefined || date > today) return <span key={date} aria-hidden="true" />;
            const datum = values.get(date);
            const level = getCellDepth(datum?.value ?? 0);
            const className = slots.cell({ className: levelBackgrounds[level as keyof typeof levelBackgrounds] });
            const label = datum?.tooltip ?? `No activity on ${DateTime.fromISO(date).toFormat("LLL d, yyyy", { locale: "en-US" })}`;
            const href = datum ? getHref?.(date) : undefined;
            const props = { className, "aria-label": label, "data-date": date, ...tooltip.targetProps(label) };
            return href
              ? renderNavigationLink(renderLink, { href, ...props, ...dayProps(date) }, date)
              : <span key={date} role="img" aria-hidden={!datum} {...props} />;
          }),
        ])}
      </div>
      <HeatLegend tooltip={tooltip} className="mt-3" />
      <ChartTooltip tooltip={tooltip}>{tooltip.active?.value}</ChartTooltip>
    </div>
  );
}
