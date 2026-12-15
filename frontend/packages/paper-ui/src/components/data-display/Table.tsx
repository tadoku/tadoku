import { focusRing } from "../../foundations/recipes";
import { cn, tv } from "../../foundations/variants";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type HTMLAttributes,
  type Key,
  type ReactNode,
} from "react";

export type TableColumnAlignment = "start" | "center" | "end";

export interface TableColumn<Row> {
  /** Stable identifier used for React keys and CSS hooks. */
  readonly id: string;
  readonly header: ReactNode;
  readonly cell: (row: Row, rowIndex: number) => ReactNode;
  readonly align?: TableColumnAlignment;
  /** Render this column's body cells as row headers. */
  readonly rowHeader?: boolean;
  /** Optional CSS width or min-width hint, for example `8rem` or `20%`. */
  readonly width?: string;
  /** Classes for this column's header cell, merged over Paper's. */
  readonly headerClassName?: string;
  /** Classes for this column's body cells, merged over Paper's. */
  readonly cellClassName?: string;
  /** In a `stacked` table, whether a phone shows the header before each cell. Off for actions; row headers never do. */
  readonly stackedLabel?: boolean;
}

export interface TableProps<Row>
  extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  readonly caption: ReactNode;
  readonly captionVisibility?: "visible" | "screen-reader";
  readonly columns: readonly TableColumn<Row>[];
  readonly rows: readonly Row[];
  readonly getRowKey?: (row: Row, rowIndex: number) => Key;
  /** Native row attributes for focus targets, current records and application styling. */
  readonly getRowProps?: (row: Row, rowIndex: number) => HTMLAttributes<HTMLTableRowElement>;
  readonly emptyMessage?: ReactNode;
  /** The table's minimum inline size before its keyboard-scrollable region overflows. */
  readonly minWidth?: string;
  readonly tableClassName?: string;
  /** Let the link in each row's header cover its whole row, so a click anywhere on the row opens the record. */
  readonly linkedRows?: boolean;
  /** On a phone, stack each row instead of scrolling, with each cell after its column's header. */
  readonly stacked?: boolean;
}

const table = tv({
  slots: {
    region: [
      "paper-table-region max-w-full overflow-x-auto overscroll-x-contain",
      "focus:scroll-smooth motion-reduce:focus:scroll-auto",
    ],
    table: "paper-table w-full border-collapse border-y border-rule text-ink tabular-nums",
    caption: [
      "paper-table__caption pb-2.5 text-start font-display text-component leading-component font-bold text-ink",
    ],
    header: [
      "paper-table__header border-b border-rule px-field-x py-field-y text-start align-bottom",
      "text-metadata leading-label font-semibold text-muted",
    ],
    cell: "paper-table__cell border-b border-rule px-field-x py-field-y text-start align-top",
    row: "",
    empty: "paper-table__empty px-field-x py-6 text-center text-muted",
    head: "",
    body: "",
  },
  variants: {
    captionVisibility: { visible: {}, "screen-reader": { caption: "paper-table__caption--screen-reader sr-only" } },
    linkedRows: {
      true: { table: "paper-table--linked-rows", row: "relative hover:bg-neutral-hover" },
    },
    stacked: {
      true: {
        region: "max-tablet:overflow-x-visible",
        table: "paper-table--stacked max-tablet:block max-tablet:min-w-0!",
        head: "max-tablet:sr-only",
        body: "max-tablet:block",
        row: "max-tablet:block max-tablet:border-b max-tablet:border-rule max-tablet:px-field-x max-tablet:py-field-y",
        cell: "max-tablet:block max-tablet:border-b-0 max-tablet:p-0 max-tablet:py-0.5 max-tablet:text-start",
        empty: "max-tablet:block",
      },
    },
  },
});

const stackedLabelClassName = "paper-table__stacked-label me-2 inline-block min-w-20 text-metadata leading-label text-muted tablet:hidden";

const alignments = {
  start: "paper-table__cell--start text-start",
  center: "paper-table__cell--center text-center",
  end: "paper-table__cell--end text-end",
} as const;

/** The mask for each pair of hidden edges, start then end; a right-to-left table hides its start on the right. */
const fades = {
  "false-false": "",
  "true-false": "[mask-image:var(--effect-table-fade-left)] rtl:[mask-image:var(--effect-table-fade-right)]",
  "false-true": "[mask-image:var(--effect-table-fade-right)] rtl:[mask-image:var(--effect-table-fade-left)]",
  "true-true": "[mask-image:var(--effect-table-fade-both)]",
} as const;

const rowHeaderClassName = "paper-table__row-header font-semibold";
const linkedRowHeaderClassName = "paper-table__row-header font-semibold [&_a]:after:absolute [&_a]:after:inset-0";

/**
 * A native data table in a labelled, keyboard-scrollable responsive region.
 * Use `rowHeader` on the column that identifies each record.
 */
export function Table<Row>({
  caption,
  captionVisibility = "visible",
  columns,
  rows,
  getRowKey,
  getRowProps,
  emptyMessage = "No data to display.",
  minWidth = `${Math.max(30, columns.length * 9)}rem`,
  tableClassName,
  linkedRows = false,
  stacked = false,
  className,
  style,
  ...regionProps
}: TableProps<Row>) {
  if (columns.length === 0) {
    throw new Error("Table requires at least one column.");
  }
  const reactId = useId();
  const captionId = `paper-table-caption-${reactId.replace(/:/gu, "")}`;
  const slots = table({ captionVisibility, linkedRows, stacked });
  // A stacked table's block layout drops its native semantics on a phone, so it states them.
  const role = (name: string) => (stacked ? { role: name } : {});
  const regionRef = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState({ start: false, end: false });

  // oxlint-disable-next-line paper/no-effect -- Fade only the edges that hide columns, as the table scrolls or resizes; cleanup removes the listener and observer.
  useEffect(() => {
    const region = regionRef.current;
    if (!region) return;
    const measure = () => {
      // A stacked table on a phone doesn't scroll, so it has no edges to fade.
      const scrolls = getComputedStyle(region).overflowX !== "visible";
      const scrolled = Math.abs(region.scrollLeft);
      const start = scrolls && scrolled > 1;
      const end = scrolls && region.scrollWidth - region.clientWidth - scrolled > 1;
      setOverflow((current) => current.start === start && current.end === end ? current : { start, end });
    };
    measure();
    region.addEventListener("scroll", measure, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    observer?.observe(region);
    if (region.firstElementChild) observer?.observe(region.firstElementChild);
    return () => {
      region.removeEventListener("scroll", measure);
      observer?.disconnect();
    };
  }, []);

  return (
    <div
      {...regionProps}
      ref={regionRef}
      className={cn(slots.region(), "paper-focus-ring", focusRing(), fades[`${overflow.start}-${overflow.end}`], className)}
      style={style}
      data-overflow-start={overflow.start}
      data-overflow-end={overflow.end}
      role="region"
      aria-labelledby={captionId}
      tabIndex={0}
    >
      <table
        {...role("table")}
        aria-labelledby={stacked ? captionId : undefined}
        className={slots.table({ className: tableClassName })}
        style={{ minInlineSize: minWidth }}
      >
        <caption id={captionId} className={slots.caption()}>
          {caption}
        </caption>
        <thead {...role("rowgroup")} className={slots.head() || undefined}>
          <tr {...role("row")}>
            {columns.map((column) => (
              <th
                {...role("columnheader")}
                key={column.id}
                scope="col"
                className={slots.header({ className: [alignments[column.align ?? "start"], column.headerClassName] })}
                style={column.width ? { width: column.width } : undefined}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody {...role("rowgroup")} className={slots.body() || undefined}>
          {rows.length === 0 ? (
            <tr {...role("row")} className={stacked ? "max-tablet:block" : undefined}>
              <td {...role("cell")} className={slots.empty()} colSpan={columns.length}>
                {emptyMessage}
              </td>
            </tr>
          ) : (
            rows.map((row, rowIndex) => {
              const rowProps = getRowProps?.(row, rowIndex);
              return (
              <tr
                {...role("row")}
                {...rowProps}
                className={slots.row({ className: rowProps?.className })}
                key={getRowKey?.(row, rowIndex) ?? rowIndex}
              >
                {columns.map((column) => {
                  const Cell = column.rowHeader ? "th" : "td";
                  return (
                    <Cell
                      {...role(column.rowHeader ? "rowheader" : "cell")}
                      key={column.id}
                      {...(column.rowHeader ? { scope: "row" as const } : {})}
                      className={slots.cell({
                        className: [
                          column.rowHeader && (linkedRows ? linkedRowHeaderClassName : rowHeaderClassName),
                          alignments[column.align ?? "start"],
                          column.cellClassName,
                        ],
                      })}
                    >
                      {stacked && !column.rowHeader && column.stackedLabel !== false ? (
                        <span className={stackedLabelClassName} aria-hidden="true">{column.header}</span>
                      ) : null}
                      {column.cell(row, rowIndex)}
                    </Cell>
                  );
                })}
              </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
