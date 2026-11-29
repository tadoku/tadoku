import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  legacyStyleguideRedirects,
  loggingFixtures,
  loggingExperimentDocuments,
  foundationDocuments,
  governanceDocuments,
  loggingPatternDocuments,
} from "../src/catalog/foundations-logging-governance";

describe("Phase 3 foundation and product content", () => {
  it("covers every canonical foundation from its Paper source", () => {
    expect(foundationDocuments).toHaveLength(10);
    expect(foundationDocuments.map((document) => document.route)).toEqual(
      expect.arrayContaining([
        "/foundations/color",
        "/foundations/iconography",
        "/foundations/brand",
      ]),
    );
    expect(foundationDocuments.every((document) =>
      document.guidance.content.every((paragraph) => !paragraph.includes("initial catalogue stub")),
    )).toBe(true);
  });

  it("keeps the logging product pattern separate from its experiment", () => {
    expect(loggingPatternDocuments[0]).toMatchObject({
      kind: "pattern",
      lifecycle: "Stable",
      route: "/patterns/logging",
    });
    expect(loggingExperimentDocuments[0]).toMatchObject({
      kind: "experiment",
      lifecycle: "Experimental",
      route: "/experiments/logging-v2",
    });
  });

  it("renders both deterministic product fixtures without a router", () => {
    for (const fixture of loggingFixtures) {
      expect(renderToString(<>{fixture.render()}</>)).toContain("paper-");
    }
  });

  it("records lifecycle, deprecation, review, and design history guidance", () => {
    const content = governanceDocuments
      .flatMap((document) => document.guidance.content)
      .join(" ");
    expect(content).toMatch(/lifecycle|Experimental/u);
    expect(content).toContain("Deprecated");
    expect(content).toContain("review date");
    expect(content).toContain("Design history");
  });

  it("plans every non-root legacy styleguide route as an exact redirect", () => {
    expect(legacyStyleguideRedirects).toHaveLength(17);
    expect(legacyStyleguideRedirects).toEqual(
      expect.arrayContaining([
        { from: "/forms", to: "/components/forms/input" },
        { from: "/navigation", to: "/components/navigation/navbar" },
        { from: "/logging-v2", to: "/experiments/logging-v2" },
      ]),
    );
  });
});

describe("Button catalogue reference", () => {
  it("documents every exported Button variant", async () => {
    const { buttonDocument } = await import("../src/catalog/button");
    const { BUTTON_VARIANTS } = await import("../src/components/actions/Button/Button");
    const variantProp = buttonDocument.api.props?.find((prop) => prop.name === "variant");
    const guidance = buttonDocument.sections.required.variants.content.join(" ");

    for (const variant of BUTTON_VARIANTS) {
      expect(variantProp?.type).toContain(`"${variant}"`);
      expect(guidance).toContain(`\`${variant}\``);
    }
  });
});
