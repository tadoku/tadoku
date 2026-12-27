import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  HeatmapChart,
  RecentHeatmap,
  Table,
  type HeatmapChartProps,
  type TableColumn,
} from "../src/components/data-display";
import {
  tableAndHeatmapChartDocuments,
  tableAndHeatmapChartFixtures,
} from "../src/catalog/table-and-heatmap-chart";
import { REQUIRED_COMPONENT_SECTION_KEYS } from "../src/catalog/schema";
import { catalogRegistry } from "../src/catalog/registry";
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

const legendNames = [
  "0 points a day",
  "Under 30 points a day",
  "30–99 points a day",
  "100–299 points a day",
  "300 or more points a day",
];

/** Both heatmaps share a GitHub-style legend: Less, five named swatches, More, with each range in a hover tooltip. */
async function expectLessToMoreLegend() {
  expect(screen.queryByText("Points per day")).toBeNull();
  expect(screen.queryByText("Not yet")).toBeNull();
  const less = screen.getByText("Less");
  const legend = less.parentElement!;
  expect(within(legend).getByText("More")).toBeInTheDocument();
  const swatches = within(legend).getAllByRole("img");
  expect(swatches.map((swatch) => swatch.getAttribute("aria-label"))).toEqual(legendNames);

  fireEvent.pointerEnter(swatches[3]);
  expect(await screen.findByRole("tooltip")).toHaveTextContent("100–299 points a day");
  fireEvent.pointerLeave(swatches[3]);
  await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
}

it.each(["annual", "recent"])("tabs once through the %s map and moves between logged dates, including zero points", async (map) => {
  const user = userEvent.setup();
  // Sunday comes after Thursday in the recent map's markup, but before it in time.
  const data = [heatmapProps.data[4], heatmapProps.data[0], heatmapProps.data[1]];
  const props = { data, today: "2023-01-05", getHref: (date: string) => `/day/${date}` };
  const { container } = render(<>
    {map === "annual" ? <HeatmapChart {...props} id="year" year={2023} /> : <RecentHeatmap {...props} weeks={2} />}
    <button>Next</button>
  </>);

  await user.tab();
  expect(screen.getByLabelText(/300 points on January 5/)).toHaveFocus();
  await user.keyboard("{ArrowLeft}");
  expect(screen.getByLabelText(/29.9 points on January 2/)).toHaveFocus();
  await user.keyboard("{ArrowLeft}");
  expect(screen.getByLabelText(/^0 points on January 1/)).toHaveFocus();
  await user.keyboard("{ArrowRight}");
  expect(screen.getByLabelText(/29.9 points on January 2/)).toHaveFocus();
  await user.tab();
  expect(screen.getByRole("button", { name: "Next" })).toHaveFocus();
  expect(container.querySelector('[data-date="2023-01-03"]')).toHaveAttribute("aria-hidden", "true");
});

describe("HeatmapChart", () => {
  it("keeps future records out of keyboard navigation even when they are the only records", async () => {
    const user = userEvent.setup();
    const future = { date: "2023-01-03", value: 5, tooltip: "Tomorrow" };
    const props = { ...heatmapProps, today: "2023-01-02", getHref: (date: string) => `/day/${date}` };
    const { rerender } = render(<HeatmapChart {...props} data={[heatmapProps.data[0], future]} />);
    await user.tab();
    expect(screen.getByLabelText(/^0 points on January 1/)).toHaveFocus();
    expect(screen.getAllByRole("link")).toHaveLength(1);

    rerender(<HeatmapChart {...props} data={[future]} />);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByLabelText("Tomorrow")).toBeNull();
  });

  it.each([2026, 2012])("puts December 31 in the last week of %i", (year) => {
    render(<HeatmapChart {...heatmapProps} year={year} data={[]} />);

    const calendar = screen.getByRole("group", { name: `Daily activity for ${year}` });
    const days = Array.from(calendar.querySelectorAll("rect"), (cell) => cell.dataset.date);
    expect(days.slice(-7)).toContain(`${year}-12-31`);
  });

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

  it("shows the supplied activity copy in a tooltip while its dated cell is hovered or focused", async () => {
    const { container } = render(<HeatmapChart {...heatmapProps} />);
    const januaryFifth = container.querySelector('[data-date="2023-01-05"]')!;

    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.pointerEnter(januaryFifth);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("300 points on January 5, 2023");
    fireEvent.pointerLeave(januaryFifth);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    fireEvent.focus(januaryFifth);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("300 points on January 5, 2023");
    fireEvent.blur(januaryFifth);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  it("draws a first-row day's tooltip outside the scrolling region, which would clip its top", async () => {
    const { container } = render(<HeatmapChart {...heatmapProps} />);
    // 2 January 2023 is a Monday, in the calendar's top row.
    fireEvent.focus(container.querySelector('[data-date="2023-01-02"]')!);

    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip).toHaveTextContent("29.9 points on January 2, 2023");
    expect(screen.getByRole("region", { name: "Daily activity for 2023" })).not.toContainElement(tooltip);
  });
  it("sums up its colours as Less to More, with each range named and in a tooltip, and no Not yet swatch", async () => {
    render(<HeatmapChart {...heatmapProps} today="2023-06-01" />);

    await expectLessToMoreLegend();
  });

  it("shows one tooltip at a time: hovering a legend swatch replaces a focused day's", async () => {
    const { container } = render(<HeatmapChart {...heatmapProps} />);
    fireEvent.focus(container.querySelector('[data-date="2023-01-05"]')!);
    await screen.findByRole("tooltip");

    fireEvent.pointerEnter(screen.getByRole("img", { name: "30–99 points a day" }));
    await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent("30–99 points a day"));
  });
});

describe("RecentHeatmap", () => {
  const recent = { today: "2023-01-05", weeks: 2, data: heatmapProps.data } as const;

  it("shows a hovered or focused day's activity in the charts' shared tooltip", async () => {
    render(<RecentHeatmap {...recent} getHref={(date) => `/day/${date}`} />);
    const day = screen.getByRole("link", { name: "300 points on January 5, 2023" });

    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.pointerEnter(day);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("300 points on January 5, 2023");
    fireEvent.pointerLeave(day);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    fireEvent.focus(day);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("300 points on January 5, 2023");
  });

  it("uses the calendar's Less to More legend", async () => {
    render(<RecentHeatmap {...recent} />);

    await expectLessToMoreLegend();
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
      validateCatalogRegistry(catalogRegistry),
    ).toEqual({ valid: true, issues: [] });

    for (const document of tableAndHeatmapChartDocuments) {
      expect(document.lifecycle).toBe("Stable");
      expect(Object.keys(document.sections?.required ?? {})).toEqual(
        expect.arrayContaining([...REQUIRED_COMPONENT_SECTION_KEYS]),
      );
    }
    expect(tableAndHeatmapChartFixtures.every((fixture) => fixture.deterministic)).toBe(
      true,
    );
  });
});
