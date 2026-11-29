import { defineCatalogDocument, type CatalogDocument, type CatalogGuide } from "./schema";

export const REVIEW_DATE = "2026-09-05";
export const PACKAGE_VERSION = "0.1.0";

interface GuidanceDocumentOptions {
  readonly id: string;
  readonly route: string;
  readonly name: string;
  readonly kind: "foundation";
  readonly summary: string;
  readonly keywords: readonly string[];
  readonly sourcePath: string;
  readonly whenToUse: readonly string[];
  readonly content: readonly string[];
  readonly requirements: readonly string[];
  readonly publicContract: readonly string[];
}

export function guidanceDocument(options: GuidanceDocumentOptions): CatalogDocument {
  return defineCatalogDocument({
    ...options,
    category: "foundations",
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

interface GovernanceDocumentOptions {
  readonly id: string;
  readonly route: string;
  readonly name: string;
  readonly summary: string;
  readonly keywords: readonly string[];
  readonly sourcePath: string;
  readonly guide: CatalogGuide;
}

/** A governance page is its guide: it has no component guidance, accessibility or API sections. */
export function governanceDocument(options: GovernanceDocumentOptions): CatalogDocument {
  return defineCatalogDocument({
    ...options,
    kind: "governance",
    category: "governance",
    aliases: [],
    lifecycle: "Experimental",
    reviewDate: REVIEW_DATE,
    packageVersion: PACKAGE_VERSION,
    guidance: { whenToUse: [], whenNotToUse: [], content: [], commonMistakes: [] },
    accessibility: { requirements: [], keyboard: [], knownConstraints: [] },
    api: { react: [], cssClasses: [], publicTypes: [], defaults: [], invalidCombinations: [] },
    fixtureIds: [],
    dependencies: { documents: [], packages: [] },
    migration: { legacy: [], notes: [] },
    changelog: [],
    behaviorTestIds: [],
  });
}
