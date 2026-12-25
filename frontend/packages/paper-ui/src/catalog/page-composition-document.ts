import { type ReactNode } from "react";
import {
  COMPONENT_PAGE_SECTION_KEYS,
  defineCatalogDocument,
  defineCatalogFixture,
  type CatalogDocument,
  type CatalogFixtureViewport,
  type RequiredComponentSections,
} from "./schema";
import { PACKAGE_VERSION } from "./guidance-document";

export const REVIEW_DATE = "2026-10-12";
const VIEWPORTS = [
  { id: "phone", label: "Phone", width: 360, height: 720 },
  { id: "tablet", label: "Tablet", width: 768, height: 800 },
  { id: "desktop", label: "Desktop", width: 1280, height: 800 },
] as const;

export function fixture(input: {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly tags: readonly string[];
  readonly code: string;
  readonly minHeight?: number;
  readonly viewports?: readonly CatalogFixtureViewport[];
  readonly render: () => ReactNode;
}) {
  return defineCatalogFixture({
    viewports: VIEWPORTS,
    ...input,
    themes: ["light", "dark"],
    densities: ["comfortable", "compact"],
    deterministic: true,
  });
}

type ComponentInput = Pick<
  CatalogDocument,
  "id" | "route" | "name" | "category" | "summary" | "keywords" | "sourcePath" | "fixtureIds"
> & {
  readonly sections: RequiredComponentSections;
  readonly commonMistakes: readonly string[];
  readonly api: CatalogDocument["api"];
  readonly dependencies?: readonly string[];
};

export function componentDocument({
  sections,
  commonMistakes,
  dependencies = [],
  ...input
}: ComponentInput): CatalogDocument {
  return defineCatalogDocument({
    ...input,
    kind: "component",
    aliases: [],
    lifecycle: "Experimental",
    reviewDate: REVIEW_DATE,
    packageVersion: PACKAGE_VERSION,
    guidance: {
      whenToUse: sections.whenToUse.content,
      whenNotToUse: sections.whenNotToUse.content,
      content: sections.contentGuidance.content,
      commonMistakes,
    },
    accessibility: {
      requirements: sections.accessibility.content,
      keyboard: [],
      knownConstraints: [],
    },
    dependencies: { documents: dependencies, packages: ["paper-ui"] },
    sections: { required: sections, pageSections: COMPONENT_PAGE_SECTION_KEYS },
  });
}
