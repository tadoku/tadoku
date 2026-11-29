import { act, fireEvent } from "@testing-library/react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { HeatmapChart } from "../src/components/data-display";

describe("HeatmapChart rendered into another document", () => {
  it("shows a cell's tooltip inside that document", async () => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const frameDocument = frame.contentDocument!;
    const frameWindow = frame.contentWindow as unknown as typeof globalThis;
    Object.defineProperty(frameWindow.SVGElement.prototype, "getBBox", {
      configurable: true,
      value: () => new DOMRect(0, 0, 180, 16),
    });
    const host = frameDocument.createElement("div");
    frameDocument.body.append(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        <HeatmapChart
          id="framed"
          year={2023}
          data={[{ date: "2023-01-05", value: 300, tooltip: "300 points on January 5, 2023" }]}
        />,
      );
    });
    const cell = frameDocument.querySelector<SVGRectElement>('rect[data-date="2023-01-05"]')!;
    await act(async () => {
      fireEvent.focus(cell);
    });

    expect(frameDocument.getElementById("paper-heatmap-tooltip-framed")?.textContent)
      .toContain("300 points on January 5, 2023");

    act(() => root.unmount());
    frame.remove();
  });
});
