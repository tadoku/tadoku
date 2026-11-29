import { defineCatalogDocument, type CatalogDocument, type CatalogGuide } from "./schema";

export const REVIEW_DATE = "2026-09-05";
export const PACKAGE_VERSION = "0.1.0";

interface GuidanceDocumentOptions {
  readonly id: string;
  readonly route: string;
  readonly name: string;
  readonly kind: "foundation" | "governance";
  readonly summary: string;
  readonly keywords: readonly string[];
  readonly sourcePath: string;
  readonly whenToUse: readonly string[];
  readonly content: readonly string[];
  readonly requirements: readonly string[];
  readonly publicContract: readonly string[];
  readonly guide?: CatalogGuide;
}

export function guidanceDocument(options: GuidanceDocumentOptions): CatalogDocument {
  return defineCatalogDocument({
    ...options,
    category: options.kind === "foundation" ? "foundations" : "governance",
    aliases: [],
    lifecycle: "Experimental",
    reviewDate: REVIEW_DATE,
    packageVersion: PACKAGE_VERSION,
    guidance: {
      whenToUse: options.whenToUse,
      whenNotToUse: [],
      content: options.content,
      commonMistakes: [],
    },
    accessibility: {
      requirements: options.requirements,
      keyboard: [],
      knownConstraints: [],
    },
    api: {
      react: [],
      cssClasses: [],
      publicTypes: [],
      defaults: options.publicContract,
      invalidCombinations: [],
    },
    fixtureIds: [],
    dependencies: { documents: [], packages: ["paper-ui"] },
    migration: {
      legacy: [],
      notes: [],
    },
    changelog: [],
    behaviorTestIds: [],
  });
}
