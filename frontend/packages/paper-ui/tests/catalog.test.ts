import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  catalogRegistry,
  CATALOG_LIFECYCLES,
  CatalogValidationError,
  catalogSectionId,
  createCatalogRegistry,
  defineCatalogFixture,
  parseCatalogText,
  REQUIRED_COMPONENT_SECTION_KEYS,
  validateCatalogFixture,
  validateCatalogRegistry,
  type CatalogDocument,
  type CatalogFixture,
  type ComponentDocumentationSections,
} from "../src/catalog";

function requiredSections(): ComponentDocumentationSections {
  return {
    required: Object.fromEntries(
      REQUIRED_COMPONENT_SECTION_KEYS.map((key) => [
        key,
        { heading: `Heading for ${key}`, content: [`Content for ${key}.`] },
      ]),
    ) as unknown as ComponentDocumentationSections["required"],
    pageSections: ["examples", "usage", "behavior", "accessibility"],
  };
}

function fixture(overrides: Partial<CatalogFixture> = {}): CatalogFixture {
  return {
    id: "button.default",
    name: "Default button",
    description: "A deterministic default-action example.",
    tags: ["button", "default"],
    themes: ["light", "dark"],
    densities: ["comfortable", "compact"],
    viewports: [
      { id: "phone", label: "Phone", width: 390, height: 844 },
      { id: "desktop", label: "Desktop", width: 1280, height: 800 },
    ],
    deterministic: true,
    render: () => createElement("button", { type: "button" }, "Save log"),
    ...overrides,
  };
}

function document(overrides: Partial<CatalogDocument> = {}): CatalogDocument {
  return {
    id: "component.button",
    route: "/components/actions/button",
    name: "Button",
    kind: "component",
    category: "actions",
    aliases: [],
    summary: "Triggers an immediate action.",
    keywords: ["button", "action"],
    lifecycle: "Stable",
    reviewDate: "2026-08-08",
    sourcePath: "src/components/actions/Button/Button.tsx",
    packageVersion: "0.1.0",
    guidance: {
      whenToUse: ["Trigger an immediate action."],
      whenNotToUse: ["Do not use it for navigation."],
      content: ["Use a short verb phrase."],
      commonMistakes: ["Do not hide the action behind vague copy."],
    },
    accessibility: {
      requirements: ["The button has an accessible name."],
      keyboard: ["Enter and Space activate the button."],
      knownConstraints: ["Loading labels need an announcement strategy."],
    },
    api: {
      react: ["Button"],
      cssClasses: ["btn"],
      publicTypes: ["ButtonProps"],
      defaults: ["type is button"],
      invalidCombinations: ["Navigation must use an anchor."],
    },
    fixtureIds: ["button.default"],
    dependencies: { documents: [], packages: ["react"] },
    sections: requiredSections(),
    ...overrides,
  };
}

function registry(
  documents: readonly CatalogDocument[] = [document()],
  fixtures: readonly CatalogFixture[] = [fixture()],
) {
  return { documents, fixtures, redirects: [] };
}

function codes(result: ReturnType<typeof validateCatalogRegistry>): string[] {
  return result.issues.map((issue) => issue.code);
}

describe("the initial catalogue", () => {
  it("is valid and provides the Phase 1 foundation and governance routes", () => {
    const result = validateCatalogRegistry(catalogRegistry);
    const routes = catalogRegistry.documents.map((entry) => entry.route);

    expect(result).toEqual({ valid: true, issues: [] });
    expect(routes).toContain("/foundations/principles");
    expect(routes).toContain("/foundations/color");
    expect(routes).toContain("/foundations/brand");
    expect(routes).toContain("/contributing");
    expect(routes).toContain("/changelog");
  });

  it("keeps the lifecycle sequence exact", () => {
    expect(CATALOG_LIFECYCLES).toEqual(["Experimental", "Stable", "Deprecated"]);
  });

  it("does not model a project owner for catalogue documents", () => {
    expect(catalogRegistry.documents.every((entry) => !("owner" in entry))).toBe(true);
  });
});

describe("fixture validation", () => {
  it("accepts router-neutral deterministic render functions without executing them", () => {
    let renderCount = 0;
    const candidate = defineCatalogFixture(
      fixture({
        render: () => {
          renderCount += 1;
          return createElement("span", null, "Fixed content");
        },
      }),
    );

    expect(validateCatalogFixture(candidate)).toEqual({ valid: true, issues: [] });
    expect(renderCount).toBe(0);
    expect(renderToString(createElement("div", null, candidate.render()))).toContain(
      "Fixed content",
    );
  });

  it.each([
    ["randomness", () => String(Math.random()), "non-deterministic-fixture"],
    ["current time", () => String(Date.now()), "non-deterministic-fixture"],
    ["network", () => fetch("/fixture-data") as never, "non-deterministic-fixture"],
    [
      "router location",
      () => String(window.location.pathname),
      "router-dependent-fixture",
    ],
  ])("rejects %s dependencies", (_name, render, expectedCode) => {
    const result = validateCatalogFixture(fixture({ render }));

    expect(result.valid).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toContain(expectedCode);
  });

  it("requires minHeight when the example opens a dialog, menu, drawer or toast", () => {
    for (const code of [
      'export const Example = () => <Modal open title="Edit" footer={null}>Body</Modal>',
      'export const Example = () => <ActionMenu label="Log actions" items={[]} />',
      'const toast = useToast()',
      'export const Example = () => <FilterMenu sections={[]} />',
    ]) {
      const result = validateCatalogFixture(fixture({ code }));
      expect(result.issues, code).toEqual([
        expect.objectContaining({ code: "invalid-fixture", path: "fixture.minHeight" }),
      ]);
      expect(validateCatalogFixture(fixture({ code, minHeight: 480 })), code).toEqual({ valid: true, issues: [] });
    }
    expect(
      validateCatalogFixture(fixture({ code: 'export const Example = () => <Button>Open modal</Button>' })),
    ).toEqual({ valid: true, issues: [] });
    expect(validateCatalogFixture(fixture({ id: "modal.x", code: undefined, tags: null! })).valid).toBe(false);
  });

  it("requires the deterministic review marker and supported preview metadata", () => {
    const result = validateCatalogFixture(
      fixture({
        deterministic: false as true,
        themes: ["sepia" as "light"],
        densities: [],
        viewports: [],
      }),
    );

    expect(result.valid).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["invalid-fixture-marker", "invalid-fixture"]),
    );
  });
});

describe("registry validation", () => {
  it("accepts a complete Stable component contract", () => {
    expect(validateCatalogRegistry(registry())).toEqual({ valid: true, issues: [] });
  });

  it("reports every missing required Stable section", () => {
    const candidate = document({
      sections: { required: {}, pageSections: ["usage"] },
    });
    const result = validateCatalogRegistry(registry([candidate]));

    expect(result.valid).toBe(false);
    expect(
      result.issues.filter((issue) => issue.code === "missing-stable-section"),
    ).toHaveLength(REQUIRED_COMPONENT_SECTION_KEYS.length);
  });

  it("requires Stable fixtures and accessibility evidence", () => {
    const candidate = document({
      fixtureIds: [],
      accessibility: { requirements: [], keyboard: [], knownConstraints: [] },
    });
    const result = validateCatalogRegistry(registry([candidate], []));

    expect(codes(result)).toEqual(
      expect.arrayContaining([
        "missing-stable-fixture",
        "missing-stable-accessibility",
      ]),
    );
  });

  it("enforces core metadata and real review dates", () => {
    const candidate = document({
      reviewDate: "2026-02-30",
      keywords: [],
    });
    const result = validateCatalogRegistry(registry([candidate]));

    expect(codes(result)).toEqual(
      expect.arrayContaining(["missing-metadata", "invalid-date"]),
    );
    expect(result.issues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining([
        "documents[0].reviewDate",
        "documents[0].keywords",
      ]),
    );
  });

  it("rejects sections the component page does not render", () => {
    const sections = requiredSections();
    const requiredWithExtra = {
      ...sections.required,
      visualRegressionNotes: {
        heading: "Visual regression notes",
        content: ["Review the baseline."],
      },
    } as ComponentDocumentationSections["required"];
    const result = validateCatalogRegistry(
      registry([
        document({
          sections: { required: requiredWithExtra, pageSections: ["usage"] },
        }),
      ]),
    );

    expect(codes(result)).toContain("invalid-section");
  });

  it("rejects invalid kind, category, lifecycle, and canonical routes", () => {
    const candidate = document({
      category: "widgets" as "actions",
      lifecycle: "stable" as "Stable",
      route: "/buttons",
    });
    const invalidKind = document({
      id: "widget.action",
      route: "/components/actions/widget",
      kind: "widget" as "component",
    });
    const result = validateCatalogRegistry(registry([candidate, invalidKind]));

    expect(codes(result)).toEqual(
      expect.arrayContaining([
        "invalid-kind",
        "invalid-category",
        "invalid-lifecycle",
        "invalid-route",
      ]),
    );
  });

  it("rejects duplicate document IDs, routes, slugs, aliases, and fixture IDs", () => {
    const first = document({ aliases: ["/old-button"] });
    const duplicateIdAndRoute = document();
    const duplicateSlug = document({
      id: "component.forms-button",
      route: "/components/forms/button",
      category: "forms",
      aliases: ["/old-button"],
    });
    const result = validateCatalogRegistry(
      registry(
        [first, duplicateIdAndRoute, duplicateSlug],
        [fixture(), fixture()],
      ),
    );

    expect(codes(result)).toEqual(
      expect.arrayContaining([
        "duplicate-document-id",
        "duplicate-route",
        "duplicate-slug",
        "duplicate-alias",
        "duplicate-fixture-id",
      ]),
    );
  });

  it("resolves fixture, document dependency, redirect, and replacement references", () => {
    const candidate = document({
      fixtureIds: ["button.missing"],
      dependencies: { documents: ["foundation.missing"], packages: [] },
    });
    const result = validateCatalogRegistry({
      documents: [candidate],
      fixtures: [fixture()],
      redirects: [{ from: "/buttons", to: "/components/actions/missing" }],
    });

    expect(codes(result)).toEqual(
      expect.arrayContaining([
        "unknown-fixture-reference",
        "unknown-document-reference",
      ]),
    );
  });

  it("requires a registered replacement and removal guidance for Deprecated entries", () => {
    const deprecated = document({ lifecycle: "Deprecated" });
    const result = validateCatalogRegistry(registry([deprecated]));

    expect(codes(result)).toContain("invalid-deprecation");
    expect(
      result.issues.filter((issue) => issue.code === "invalid-deprecation"),
    ).toHaveLength(2);
  });

  it("accepts deprecation only with a different registered replacement", () => {
    const replacement = document();
    const deprecated = document({
      id: "component.old-button",
      route: "/components/actions/old-button",
      lifecycle: "Deprecated",
      migration: {
        replacementDocumentId: replacement.id,
        removalGuidance: "Remove after all applications migrate in Phase 8.",
      },
    });

    expect(validateCatalogRegistry(registry([replacement, deprecated]))).toEqual({
      valid: true,
      issues: [],
    });
  });

  it("requires every pattern to record its task, anatomy, behaviour, controls and export status", () => {
    const pattern = document({
      id: "pattern.filter-bar",
      route: "/patterns/filter-bar",
      name: "Filter bar",
      kind: "pattern",
      category: "patterns",
      lifecycle: "Experimental",
      sections: undefined,
      guide: { heading: "Composition", blocks: [{ kind: "paragraph", text: "Order the parts." }] },
    });
    expect(validateCatalogRegistry(registry([pattern]))).toEqual({ valid: true, issues: [] });

    const incomplete = {
      ...pattern,
      guidance: { ...pattern.guidance, whenNotToUse: [] },
      accessibility: { ...pattern.accessibility, keyboard: [] },
      api: { ...pattern.api, react: [], invalidCombinations: [] },
      guide: undefined,
    };
    const result = validateCatalogRegistry(registry([incomplete]));
    expect(
      result.issues.filter((issue) => issue.code === "missing-pattern-section").map((issue) => issue.path).sort(),
    ).toEqual([
      "documents[0].accessibility.keyboard",
      "documents[0].api.invalidCombinations",
      "documents[0].api.react",
      "documents[0].guidance.whenNotToUse",
      "documents[0].guide",
    ]);
  });

  it("throws structured issues when constructing an invalid registry", () => {
    expect(() => createCatalogRegistry(registry([document({ fixtureIds: [] })], []))).toThrow(
      CatalogValidationError,
    );
  });
});

describe("catalogue text", () => {
  it("parses code spans, external links and document links with an optional section", () => {
    expect(
      parseCatalogText(
        "Use [Modal](component.modal#usage) or `[x](y)`, see [docs](https://example.com) and [Logging](pattern.logging).",
      ),
    ).toEqual([
      { kind: "text", text: "Use " },
      { kind: "document-link", label: "Modal", documentId: "component.modal", section: "usage" },
      { kind: "text", text: " or " },
      { kind: "code", text: "[x](y)" },
      { kind: "text", text: ", see " },
      { kind: "external-link", label: "docs", href: "https://example.com" },
      { kind: "text", text: " and " },
      { kind: "document-link", label: "Logging", documentId: "pattern.logging" },
      { kind: "text", text: "." },
    ]);
  });

  it("derives guide heading anchors from the heading text", () => {
    expect(catalogSectionId("States the screen can reach")).toBe("states-the-screen-can-reach");
  });
});

describe("catalogue links", () => {
  const modal = document({
    id: "component.modal",
    route: "/components/overlays/modal",
    name: "Modal",
    category: "overlays",
  });
  const pattern = document({
    id: "pattern.filter-bar",
    route: "/patterns/filter-bar",
    name: "Filter bar",
    kind: "pattern",
    category: "patterns",
    lifecycle: "Experimental",
    sections: undefined,
    guide: {
      heading: "Composition",
      blocks: [{ kind: "heading", text: "States the screen can reach" }],
    },
  });

  function linking(text: string, extra: Partial<CatalogDocument> = {}) {
    const source = document({
      guidance: { ...document().guidance, content: [text] },
      ...extra,
    });
    return validateCatalogRegistry(registry([source, modal, pattern]));
  }

  it("accepts links to registered documents, their sections and external pages", () => {
    expect(
      linking(
        "Use the [Modal examples](component.modal#examples), the [states](pattern.filter-bar#states-the-screen-can-reach) and [MDN](https://developer.mozilla.org).",
      ),
    ).toEqual({ valid: true, issues: [] });
  });

  it("rejects a link to an unregistered document", () => {
    const result = linking("Use [Popover](component.popover).");
    expect(result.issues).toEqual([
      expect.objectContaining({
        code: "unknown-document-reference",
        path: "documents[0].guidance.content[0]",
      }),
    ]);
  });

  it("rejects a link from a page to itself", () => {
    expect(codes(linking("Use [Button](component.button#usage)."))).toEqual(["invalid-link"]);
  });

  it("rejects a section the target page does not render", () => {
    expect(codes(linking("Use [Modal](component.modal#composition)."))).toEqual(["invalid-link"]);
  });

  it("rejects route paths and other non-document targets", () => {
    expect(codes(linking("Use [Modal](/components/overlays/modal)."))).toEqual(["invalid-link"]);
    expect(codes(linking("Use [Modal](http://example.com)."))).toEqual(["invalid-link"]);
  });

  it("rejects linking the same page twice in one block", () => {
    expect(
      codes(linking("Use [Modal](component.modal) unless [Modal](component.modal#examples) is wrong.")),
    ).toEqual(["invalid-link"]);
  });

  it("rejects linking the same page twice in one section", () => {
    expect(
      codes(linking("Use [Modal](component.modal).", {
        guidance: {
          ...document().guidance,
          content: ["Use [Modal](component.modal).", "Then [Modal](component.modal#examples) again."],
        },
      })),
    ).toEqual(["invalid-link"]);
    const guided = (blocks: NonNullable<CatalogDocument["guide"]>["blocks"]) =>
      validateCatalogRegistry(registry([document({ guide: { heading: "Guide", blocks } }), modal, pattern]));
    expect(
      codes(guided([
        { kind: "paragraph", text: "Use [Modal](component.modal)." },
        { kind: "steps", steps: [{ title: "Open", text: "Open the [Modal](component.modal)." }] },
      ])),
    ).toEqual(["invalid-link"]);
  });

  it("allows linking the same page again in a later section", () => {
    expect(
      linking("Use [Modal](component.modal).", {
        guidance: {
          ...document().guidance,
          whenToUse: ["Open a [Modal](component.modal)."],
          content: ["Use [Modal](component.modal)."],
        },
        guide: {
          heading: "Guide",
          blocks: [
            { kind: "paragraph", text: "Use [Modal](component.modal)." },
            { kind: "table", caption: "T", columns: ["A"], rows: [["[Modal](component.modal)"], ["[Modal](component.modal)"]] },
            { kind: "heading", text: "Later" },
            { kind: "paragraph", text: "Use [Modal](component.modal#examples)." },
          ],
        },
      }),
    ).toEqual({ valid: true, issues: [] });
  });

  it("checks every rendered prose field, including guides, tables and fixture descriptions", () => {
    const source = document({
      sections: {
        ...requiredSections(),
        required: {
          ...requiredSections().required,
          relatedPatterns: { heading: "Related", content: ["[Gone](component.gone)"] },
        },
      },
      api: {
        ...document().api,
        props: [{ name: "x", type: "string", description: "[Gone](component.gone)" }],
      },
      guide: {
        heading: "Guide",
        blocks: [
          { kind: "paragraph", text: "[Gone](component.gone)" },
          { kind: "steps", steps: [{ title: "One", text: "[Gone](component.gone)" }] },
          { kind: "table", caption: "T", columns: ["A"], rows: [["[Gone](component.gone)"]] },
        ],
      },
    });
    const result = validateCatalogRegistry(
      registry([source], [fixture({ description: "[Gone](component.gone)" })]),
    );
    expect(result.issues.map((issue) => issue.path).sort()).toEqual([
      "documents[0].api.props[0].description",
      "documents[0].guide.blocks[0].text",
      "documents[0].guide.blocks[1].steps[0].text",
      "documents[0].guide.blocks[2].rows[0][0]",
      "documents[0].sections.required.relatedPatterns.content[0]",
      "fixtures[0].description",
    ]);
  });
});

describe("catalogue source links", () => {
  it("point every document at a file that exists", () => {
    const repositoryRoot = resolve("../../..");
    const missing = catalogRegistry.documents
      .map((document) => document.sourcePath)
      .filter(
        (path) =>
          !existsSync(path.startsWith("docs/") ? resolve(repositoryRoot, path) : path),
      );

    expect(missing).toEqual([]);
  });
});
