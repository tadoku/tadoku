import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Table } from "../src";

const columns = [{ id: "name", header: "Name", cell: (row: string) => row }];

/** Gives the scrolling region a layout jsdom lacks: `content` pixels wide inside a `width`-pixel view. */
function layOut(region: HTMLElement, width: number, content: number) {
  Object.defineProperty(region, "clientWidth", { configurable: true, value: width });
  Object.defineProperty(region, "scrollWidth", { configurable: true, value: content });
}

function scrollTo(region: HTMLElement, left: number) {
  region.scrollLeft = left;
  fireEvent.scroll(region);
}

const shades = (region: HTMLElement) => [region.dataset.overflowStart === "true", region.dataset.overflowEnd === "true"];

function renderTable() {
  // ResizeObserver reports the first size on observe, as browsers do.
  vi.stubGlobal("ResizeObserver", class {
    constructor(private readonly callback: () => void) {}
    observe() { this.callback(); }
    disconnect() {}
  });
  render(<Table caption="Readers" columns={columns} rows={["Ada", "Grace"]} />);
  const region = screen.getByRole("region", { name: "Readers" });
  return { region };
}

describe("Table edge fades", () => {
  it("fades no edge when the table fits", () => {
    const { region } = renderTable();
    layOut(region, 400, 400);
    scrollTo(region, 0);
    expect(shades(region)).toEqual([false, false]);
  });

  it("fades only the edge that hides columns as the table scrolls", () => {
    const { region } = renderTable();
    layOut(region, 400, 1000);
    scrollTo(region, 0);
    expect(shades(region)).toEqual([false, true]);
    scrollTo(region, 300);
    expect(shades(region)).toEqual([true, true]);
    scrollTo(region, 600);
    expect(shades(region)).toEqual([true, false]);
  });

  it("paints no paper-coloured covers, so no band shows on another surface", () => {
    const { region } = renderTable();
    expect(region.className).not.toContain("--effect-table-scroll");
  });
});
