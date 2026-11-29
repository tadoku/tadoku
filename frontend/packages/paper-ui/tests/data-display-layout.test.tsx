import { fireEvent, render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  HeatmapChart,
  Table,
  type HeatmapChartProps,
  type TableColumn,
} from "../src/components/data-display";
import {
  tableAndHeatmapChartDocuments,
  tableAndHeatmapChartFixtures,
} from "../src/catalog/table-and-heatmap-chart";
import { REQUIRED_COMPONENT_SECTION_KEYS } from "../src/catalog/schema";
import { validateCatalogRegistry } from "../src/catalog/validation";

interface ReadingRow {
  readonly id: string;
  readonly title: string;
  readonly pages: number;
}

const columns: readonly TableColumn<ReadingRow>[] = [
  {
    id: "title",
    header: "Title",
    rowHeader: true,
    cell: (row) => row.title,
  },
  {
    id: "pages",
    header: "Pages",
    align: "end",
    cell: (row) => row.pages,
  },
];

const rows: readonly ReadingRow[] = [
  { id: "book-1", title: "Convenience Store Woman", pages: 73 },
  { id: "book-2", title: "The Three-Body Problem", pages: 42 },
];

const heatmapProps: HeatmapChartProps = {
  id: "reading-activity-2023",
  year: 2023,
  data: [
    { date: "2023-01-01", value: 0, tooltip: "0 points on January 1, 2023" },
    { date: "2023-01-02", value: 29.9, tooltip: "29.9 points on January 2, 2023" },
    // Bands follow the one-decimal display, so 29.96 points shows and colours as 30.
    { date: "2023-01-03", value: 29.96, tooltip: "30 points on January 3, 2023" },
    { date: "2023-01-04", value: 100, tooltip: "100 points on January 4, 2023" },
    { date: "2023-01-05", value: 300, tooltip: "300 points on January 5, 2023" },
  ],
};

function calendarCells(svg: SVGSVGElement): readonly SVGRectElement[] {
  return Array.from(
    svg.querySelectorAll<SVGRectElement>('rect[width="10"][height="10"]'),
  );
}

function intensityLevel(cell: SVGRectElement): string | undefined {
  const explicitLevel = cell.getAttribute("data-level");
  if (explicitLevel) return explicitLevel;

  const legacyClasses = [
    "fill-stone-200",
    "fill-teal-300",
    "fill-teal-500",
    "fill-teal-700",
    "fill-teal-900",
  ];
  const legacyLevel = legacyClasses.findIndex((className) =>
    cell.classList.contains(className),
  );
  return legacyLevel === -1 ? undefined : String(legacyLevel);
}

function tooltipIsHidden(tooltip: SVGGElement): boolean {
  return tooltip.classList.contains("hidden") ||
    tooltip.hasAttribute("hidden") ||
    tooltip.getAttribute("aria-hidden") === "true";
}

describe("Table", () => {
  it("forwards native row attributes so a current record can be identified and focused across reordering", () => {
    const getRowProps = (row: ReadingRow) => ({
      id: `reading-${row.id}`,
      tabIndex: -1,
      "aria-current": row.id === "book-2" ? "true" as const : undefined,
      className: row.id === "book-2" ? "current-reading" : undefined,
    });
    const { rerender } = render(
      <Table caption="Reading rows" columns={columns} rows={rows}
        getRowKey={(row) => row.id} getRowProps={getRowProps} />,
    );
    const current = screen.getByRole("row", { name: "The Three-Body Problem 42" });
    expect(current).toHaveAttribute("id", "reading-book-2");
    expect(current).toHaveAttribute("aria-current", "true");
    expect(current).toHaveClass("current-reading");
    current.focus();
    expect(current).toHaveFocus();
    rerender(
      <Table caption="Reading rows" columns={columns} rows={[...rows].reverse()}
        getRowKey={(row) => row.id} getRowProps={getRowProps} />,
    );
    expect(screen.getByRole("row", { name: "The Three-Body Problem 42" })).toBe(current);
    expect(current).toHaveFocus();
  });

  it("renders native caption, column headers, and identifying row headers", () => {
    render(
      <Table
        caption="Recent reading"
        columns={columns}
        rows={rows}
        getRowKey={(row) => row.id}
      />,
    );

    const region = screen.getByRole("region", { name: "Recent reading" });
    const table = within(region).getByRole("table", { name: "Recent reading" });
    expect(region).toHaveAttribute("tabindex", "0");
    expect(table).toHaveStyle("min-inline-size: 30rem");
    expect(within(table).getAllByRole("columnheader")).toHaveLength(2);
    expect(within(table).getByRole("rowheader", { name: "Convenience Store Woman" })).toHaveAttribute(
      "scope",
      "row",
    );
    expect(within(table).getByRole("cell", { name: "73" })).toHaveClass(
      "paper-table__cell--end",
    );
  });

  it("keeps table structure and a specific message when rows are empty", () => {
    render(
      <Table
        caption="Recent reading"
        captionVisibility="screen-reader"
        columns={columns}
        rows={[]}
        emptyMessage="No reading logged yet."
      />,
    );

    expect(screen.getByRole("table", { name: "Recent reading" })).toBeInTheDocument();
    expect(screen.getByText("No reading logged yet.")).toHaveAttribute("colspan", "2");
    expect(screen.getByText("Recent reading")).toHaveClass(
      "paper-table__caption--screen-reader",
    );
  });

  it("rejects a table without columns instead of emitting invalid structure", () => {
    expect(() =>
      renderToStaticMarkup(<Table caption="Invalid" columns={[]} rows={rows} />),
    ).toThrow("Table requires at least one column.");
  });
});

describe("HeatmapChart", () => {
  it("renders the requested year as the original month-by-weekday calendar", () => {
    const { container } = render(<HeatmapChart {...heatmapProps} />);

    const svg = container.querySelector<SVGSVGElement>("svg.paper-heatmap");
    expect(svg).toBeInstanceOf(SVGSVGElement);
    const labels = Array.from(container.querySelectorAll(".paper-heatmap__axis-label"), (label) => label.textContent);
    expect(labels).toEqual(expect.arrayContaining([
      "Jan", "Feb", "Mar", "Apr", "May", "Jun",
      "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ]));
    expect(labels).toEqual(expect.arrayContaining(["Mon", "Wed", "Fri", "Sun"]));

    const cells = calendarCells(svg!);
    expect(cells).toHaveLength(53 * 7);
    expect(cells[0]).toHaveAttribute("x", "30");
    expect(cells[0]).toHaveAttribute("y", "15");
    expect(cells[1]).toHaveAttribute("y", "28");
    expect(cells[7]).toHaveAttribute("x", "43");
    expect(cells.every((cell) =>
      cell.getAttribute("width") === "10" && cell.getAttribute("height") === "10"
    )).toBe(true);
  });

  it("maps dated activity onto five fixed points-per-day levels without changing cell geometry", () => {
    const { container } = render(<HeatmapChart {...heatmapProps} />);
    const svg = container.querySelector<SVGSVGElement>("svg.paper-heatmap")!;
    const cells = calendarCells(svg);

    // 2023 starts on Sunday. January 1 occupies the final row of the first
    // week, followed by January 2-5 in the first four rows of the next week.
    expect(intensityLevel(cells[6])).toBe("0");
    expect(intensityLevel(cells[7])).toBe("1");
    expect(intensityLevel(cells[8])).toBe("2");
    expect(intensityLevel(cells[9])).toBe("3");
    expect(intensityLevel(cells[10])).toBe("4");
  });

  it("reveals the supplied activity copy while its dated cell is hovered", () => {
    const { container } = render(<HeatmapChart {...heatmapProps} />);
    const svg = container.querySelector<SVGSVGElement>("svg.paper-heatmap")!;
    const januaryFifth = calendarCells(svg)[10];
    const tooltipText = screen.getByText("300 points on January 5, 2023");
    Object.defineProperty(tooltipText, "getBBox", { value: () => new DOMRect(0, 0, 180, 16) });
    const tooltip = tooltipText.closest("g");

    expect(tooltip).toBeInstanceOf(SVGGElement);
    expect(tooltipIsHidden(tooltip!)).toBe(true);
    fireEvent.mouseOver(januaryFifth);
    expect(tooltipIsHidden(tooltip!)).toBe(false);
    fireEvent.mouseOut(januaryFifth);
    expect(tooltipIsHidden(tooltip!)).toBe(true);
  });

  it.each(["2023-01-02", "2023-12-31"])("keeps a scaled calendar tooltip sized and contained in SVG units at %s", (date) => {
    const { container } = render(<HeatmapChart {...heatmapProps} data={[{ date, value: 10, tooltip: "A recorded reading session" }]} />);
    const cell = container.querySelector(`[data-date="${date}"]`)!;
    const text = screen.getByText("A recorded reading session");
    // A responsive SVG doubles the rendered pixels, while its viewBox units stay fixed.
    Object.defineProperty(text, "getBBox", { value: () => new DOMRect(0, 0, 180, 16) });
    vi.spyOn(text, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 360, 32));
    fireEvent.focus(cell);

    const tooltip = text.closest("g")!;
    // The outline starts at the box's top-left corner, runs to its right edge, then down to its bottom edge.
    const [x, y, right, bottom] = tooltip.querySelector("path")!.getAttribute("d")!.match(/^M(-?[\d.]+),(-?[\d.]+) H(-?[\d.]+) V(-?[\d.]+)/)!.slice(1).map(Number);
    expect(tooltipIsHidden(tooltip)).toBe(false);
    expect(right - x).toBe(192);
    expect(bottom - y).toBe(28);
    expect(x).toBeGreaterThanOrEqual(0);
    const [minX, , viewWidth] = container.querySelector<SVGSVGElement>("svg.paper-heatmap")!.getAttribute("viewBox")!.split(" ").map(Number);
    expect(x).toBeGreaterThanOrEqual(minX);
    expect(right).toBeLessThanOrEqual(minX + viewWidth);
    fireEvent.blur(cell);
    expect(tooltipIsHidden(tooltip)).toBe(true);
  });
});

describe("Phase 3 data-display catalogue contracts", () => {
  it("keeps every copied data-display example self-identifying with imports", () => {
    for (const fixture of tableAndHeatmapChartFixtures) {
      expect(fixture.code, fixture.id).toMatch(/from ['"]paper-ui['"]/);
    }
  });

  it("documents HeatmapChart with an original-style full-year activity fixture", () => {
    const fixture = tableAndHeatmapChartFixtures.find(
      (candidate) => candidate.id === "heatmap-chart.reading-activity",
    );
    expect(fixture).toBeDefined();
    expect(fixture!.name).toMatch(/year|annual|2023/iu);
    expect(fixture!.description).toMatch(/year|calendar|daily activity/iu);
    expect(fixture!.code).toContain("year={heatmapYear}");
    expect(fixture!.code).toContain("data={heatmapData}");
    expect(fixture!.code).not.toContain("columns=");
    expect(fixture!.code).not.toContain("rows=");

    const { container } = render(fixture!.render());
    const svg = container.querySelector<SVGSVGElement>("svg.paper-heatmap");
    expect(svg).toBeInstanceOf(SVGSVGElement);
    expect(calendarCells(svg!)).toHaveLength(53 * 7);
    const labels = Array.from(container.querySelectorAll(".paper-heatmap__axis-label"), (label) => label.textContent);
    expect(labels).toEqual(expect.arrayContaining(["Jan", "Dec"]));
  });

  it("publishes deterministic fixtures and complete valid Stable documents", () => {
    expect(
      validateCatalogRegistry({
        documents: tableAndHeatmapChartDocuments,
        fixtures: tableAndHeatmapChartFixtures,
        redirects: [],
      }),
    ).toEqual({ valid: true, issues: [] });

    for (const document of tableAndHeatmapChartDocuments) {
      expect(document.lifecycle).toBe("Stable");
      expect(Object.keys(document.sections?.required ?? {})).toEqual(
        expect.arrayContaining([...REQUIRED_COMPONENT_SECTION_KEYS]),
      );
      expect(Object.keys(document.sections?.required ?? {})).toHaveLength(16);
    }
    expect(tableAndHeatmapChartFixtures.every((fixture) => fixture.deterministic)).toBe(
      true,
    );
  });
});
