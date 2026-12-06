import { describe, expect, it } from "vitest";

import { palette, theme, themeCss } from "../src/tokens";

describe("theme tokens", () => {
  it("does not publish primitive palette ramps as utilities", () => {
    const declared = new Set([...themeCss().matchAll(/(--color-[\w-]+):/g)].map(([, name]) => name));
    const primitives = Object.entries(palette).flatMap(([ramp, steps]) =>
      typeof steps === "string" ? [`--color-${ramp}`] : Object.keys(steps).map((step) => `--color-${ramp}-${step}`),
    );
    expect(primitives.filter((name) => declared.has(name))).toEqual([]);
    expect(declared.has("--color-link")).toBe(true);
  });

  it("keeps activity colours off the violet link and action ramp", () => {
    const colors = theme.color as Record<string, unknown>;
    const resolve = (value: unknown): string[] => {
      if (typeof value === "object" && value) return Object.values(value).flatMap(resolve);
      const reference = String(value).match(/^var\(--color-([\w-]+)\)$/)?.[1];
      return reference ? resolve(colors[reference]) : [String(value)];
    };
    const violet = new Set<string>(Object.values(palette.violet));
    const activities = Object.keys(colors).filter((name) => name.startsWith("activity-"));
    expect(activities.length).toBeGreaterThan(0);
    expect(activities.filter((name) => resolve(colors[name]).some((value) => violet.has(value)))).toEqual([]);
  });
});
