/**
 * Chart color roles resolve through the active Paper theme. The pattern and
 * dash metadata keep adjacent categories distinguishable without hue alone.
 */
export const chartPalette = [
  "var(--color-chart-1)",
  "var(--color-chart-2)",
  "var(--color-chart-3)",
  "var(--color-chart-4)",
  "var(--color-chart-5)",
  "var(--color-chart-6)",
  "var(--color-chart-7)",
  "var(--color-chart-8)",
] as const;

interface ChartMark {
  dash: readonly number[];
  pattern: "solid" | "diagonal" | "dots" | "crosshatch";
  pointStyle: "circle" | "rect" | "triangle" | "rectRot";
}

/** The four marks repeat, so the fifth color has the first one's mark. */
function markOf(index: number): ChartMark {
  switch (index % 4) {
    case 1: return { dash: [6, 3], pattern: "diagonal", pointStyle: "rect" };
    case 2: return { dash: [2, 2], pattern: "dots", pointStyle: "triangle" };
    case 3: return { dash: [8, 3, 2, 3], pattern: "crosshatch", pointStyle: "rectRot" };
    default: return { dash: [], pattern: "solid", pointStyle: "circle" };
  }
}

export const chartCategoryStyles = chartPalette.map((color, index) => ({ color, ...markOf(index) }));

export type ChartCategoryStyle = (typeof chartCategoryStyles)[number];

/** Backward-readable name for consumers that describe chart categories as series. */
export const chartSeries = chartCategoryStyles;
export type ChartSeries = ChartCategoryStyle;
