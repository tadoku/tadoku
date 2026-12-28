import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StackedBarChart, type StackedBarChartProps } from "./StackedBarChart";

const series = [
  { id: "reading", label: "Reading", color: "var(--color-activity-reading)" },
  { id: "listening", label: "Listening", color: "var(--color-activity-listening)" },
  { id: "speaking", label: "Speaking", color: "var(--color-activity-speaking)" },
];

const props: StackedBarChartProps = {
  start: "2026-09-01",
  end: "2026-09-10",
  series,
  days: [
    { date: "2026-09-02", values: { reading: 300, listening: 100 } },
    { date: "2026-09-09", values: { reading: 12.5 } },
    { date: "2026-10-01", values: { reading: 999 } },
  ],
  label: "Points per day by activity",
  description: "412.5 points over 10 days; the best day was 2 Sept with 400.",
};

const desktop = (container: HTMLElement) =>
  container.querySelector<HTMLElement>(".paper-stacked-bar-chart__drawing--desktop")!;
const titles = (drawing: HTMLElement) =>
  within(drawing).getAllByRole("img").map((day) => day.getAttribute("aria-label"));

describe("StackedBarChart", () => {
  it("is a group named and described for assistive technology", () => {
    render(<StackedBarChart {...props} />);

    const chart = screen.getByRole("group", { name: "Points per day by activity" });
    expect(chart).toHaveAccessibleDescription("412.5 points over 10 days; the best day was 2 Sept with 400.");
  });

  it("keeps the group name without a description", () => {
    const { description: _description, ...withoutDescription } = props;
    render(<StackedBarChart {...withoutDescription} />);

    const chart = screen.getByRole("group", { name: props.label });
    expect(chart).not.toHaveAttribute("aria-describedby");
    expect(chart.querySelector("p[hidden]")).toBeNull();
  });

  it("draws a slot for every calendar day in the range, including days without points, and ignores days outside it", () => {
    const { container } = render(<StackedBarChart {...props} />);

    const days = titles(desktop(container));
    expect(days).toHaveLength(10);
    expect(days[0]).toBe("1 Sept 2026: 0 points");
    expect(days.join()).not.toContain("999");
  });

  it("names the date, the total and each series' points for a day", () => {
    const { container } = render(<StackedBarChart {...props} />);

    expect(titles(desktop(container))[1]).toBe("2 Sept 2026: 400 points (Reading 300, Listening 100)");
  });

  it("shows a hovered day's date, points, running total and each series' points in a tooltip", async () => {
    const { container } = render(<StackedBarChart {...props} runningTotal />);

    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.pointerEnter(within(desktop(container)).getByRole("img", { name: /^2 Sept 2026: / }));
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip).toHaveTextContent("2 Sept 2026");
    expect(tooltip).toHaveTextContent("400 points · 400 in total");
    expect(within(tooltip).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Reading300", "Listening100"]);
  });

  it("marks the day its tooltip describes, in every drawing, until the tooltip closes", async () => {
    const { container } = render(<StackedBarChart {...props} />);
    const marked = () => Array.from(container.querySelectorAll("[data-active]"), (day) => day.getAttribute("aria-label"));
    const day = within(desktop(container)).getByRole("img", { name: /^2 Sept 2026: / });

    expect(marked()).toEqual([]);
    fireEvent.pointerEnter(day);
    await screen.findByRole("tooltip");
    expect(marked()).toEqual([day.getAttribute("aria-label"), day.getAttribute("aria-label")]);
    fireEvent.pointerLeave(day);
    await waitFor(() => expect(marked()).toEqual([]));
  });

  it("is one tab stop that starts at the latest day with points, moves by arrow key and hides its tooltip on Escape", async () => {
    const user = userEvent.setup();
    const { container } = render(<StackedBarChart {...props} />);
    const day = (name: RegExp) => within(desktop(container)).getByRole("img", { name });

    await user.tab();
    expect(day(/^9 Sept 2026: /)).toHaveFocus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("9 Sept 2026");
    await user.keyboard("{ArrowLeft}");
    expect(day(/^8 Sept 2026: /)).toHaveFocus();
    expect(screen.getByRole("tooltip")).toHaveTextContent("8 Sept 2026");
    await user.keyboard("{End}");
    expect(day(/^10 Sept 2026: /)).toHaveFocus();
    await user.keyboard("{Home}");
    expect(day(/^1 Sept 2026: /)).toHaveFocus();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  it("stacks series in the given order with heights in proportion to their points", () => {
    const { container } = render(<StackedBarChart {...props} />);

    const [reading, listening] = Array.from(
      desktop(container).querySelectorAll(".paper-stacked-bar-chart__day")[1].querySelectorAll<SVGRectElement>("rect[data-series]"),
    );
    const top = (rect: SVGRectElement) => Number(rect.getAttribute("y"));
    const height = (rect: SVGRectElement) => Number(rect.getAttribute("height"));
    expect(reading.dataset.series).toBe("reading");
    expect(listening.dataset.series).toBe("listening");
    expect(top(listening) + height(listening)).toBeCloseTo(top(reading));
    expect(height(reading) / height(listening)).toBeCloseTo(3);
  });

  it("keeps a contest's first day a bar, not a block across the whole plot", () => {
    const { container } = render(
      <StackedBarChart {...props} start="2026-09-02" end="2026-09-02" days={[{ date: "2026-09-02", values: { reading: 40 } }]} />,
    );

    const svg = desktop(container).querySelector("svg")!;
    const bar = svg.querySelector<SVGRectElement>("rect[data-series]")!;
    const plotWidth = svg.viewBox.baseVal.width;
    const width = Number(bar.getAttribute("width"));
    expect(width).toBeLessThan(plotWidth / 10);
    const slot = svg.querySelector<SVGRectElement>(".paper-stacked-bar-chart__day > rect:not([data-series])")!;
    expect(Number(bar.getAttribute("x")) + width / 2).toBeCloseTo(
      Number(slot.getAttribute("x")) + Number(slot.getAttribute("width")) / 2,
    );
  });

  it("labels the points axis at zero, half and a round maximum at or above the best day", () => {
    const { container } = render(<StackedBarChart {...props} />);

    const labels = Array.from(desktop(container).querySelectorAll(".paper-stacked-bar-chart__axis--points"), (text) =>
      text.textContent,
    );
    expect(labels).toEqual(["0", "200", "400"]);
  });

  it("adds a running total on its own axis and in the legend only when asked", () => {
    const { container, rerender } = render(<StackedBarChart {...props} />);
    expect(screen.queryByText("Running total")).not.toBeInTheDocument();
    expect(desktop(container).querySelector(".paper-stacked-bar-chart__total")).toBeNull();

    rerender(<StackedBarChart {...props} days={[...props.days, { date: "2026-09-10", values: { reading: 11800 } }]} runningTotal />);
    const totals = Array.from(desktop(container).querySelectorAll(".paper-stacked-bar-chart__axis--total"), (text) =>
      text.textContent,
    );
    expect(totals).toEqual(["0", "7.5k", "15k"]);
    expect(desktop(container).querySelector(".paper-stacked-bar-chart__total")).not.toBeNull();
    expect(titles(desktop(container))[9]).toBe("10 Sept 2026: 11,800 points, 12,212.5 in total (Reading 11,800)");
    expect(screen.getByText("Running total")).toBeInTheDocument();
  });

  it("lists only the series with points in the legend", () => {
    render(<StackedBarChart {...props} />);

    expect(screen.getByText("Reading")).toBeInTheDocument();
    expect(screen.getByText("Listening")).toBeInTheDocument();
    expect(screen.queryByText("Speaking")).not.toBeInTheDocument();
  });

  it("labels short ranges by day and long ranges by month", () => {
    const { container, rerender } = render(<StackedBarChart {...props} />);
    const ticks = () =>
      Array.from(desktop(container).querySelectorAll(".paper-stacked-bar-chart__axis--date"), (text) => text.textContent);
    expect(ticks()).toEqual(["1 Sept", "4 Sept", "7 Sept", "10 Sept"]);

    rerender(<StackedBarChart {...props} start="2026-09-15" end="2026-12-31" />);
    expect(ticks()).toEqual(["Oct", "Nov", "Dec"]);
  });

  it("draws an empty range without failing", () => {
    const { container } = render(<StackedBarChart {...props} days={[]} runningTotal />);

    expect(titles(desktop(container))).toHaveLength(10);
    expect(container.innerHTML).not.toContain("NaN");
  });

  it("renders on the server without a DOM", () => {
    const html = renderToString(<StackedBarChart {...props} runningTotal />);

    expect(html).toContain('role="group"');
    expect(html).toContain("2 Sept 2026: 400 points");
  });
});
