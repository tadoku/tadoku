import { catalogSectionId, parseCatalogText } from "./catalog-text";
import type { CatalogDocument, CatalogRegistryInput, CatalogValidationIssue } from "./schema";
import { addIssue, ID_PATTERN } from "./validation-primitives";

type Prose = readonly (readonly [path: string, text: string])[];

function list(path: string, texts: readonly string[] | undefined): Prose {
  return (texts ?? []).map((text, index) => [`${path}[${index}]`, text] as const);
}

function documentProse(document: CatalogDocument, path: string): Prose {
  const { guidance, accessibility, api, sections, guide } = document;
  return [
    ...Object.entries(guidance ?? {}).flatMap(([key, texts]) =>
      list(`${path}.guidance.${key}`, texts),
    ),
    ...Object.entries(accessibility ?? {}).flatMap(([key, texts]) =>
      list(`${path}.accessibility.${key}`, texts),
    ),
    ...list(`${path}.api.defaults`, api?.defaults),
    ...list(`${path}.api.invalidCombinations`, api?.invalidCombinations),
    ...(api?.props ?? []).map(
      (prop, index) => [`${path}.api.props[${index}].description`, prop.description] as const,
    ),
    ...Object.entries(sections?.required ?? {}).flatMap(([key, section]) =>
      list(`${path}.sections.required.${key}.content`, section?.content),
    ),
    ...(guide?.blocks ?? []).flatMap((block, index): Prose => {
      const blockPath = `${path}.guide.blocks[${index}]`;
      switch (block.kind) {
        case "paragraph":
          return [[`${blockPath}.text`, block.text]];
        case "steps":
          return block.steps.map((step, stepIndex) => [
            `${blockPath}.steps[${stepIndex}].text`,
            step.text,
          ]);
        case "table":
          return block.rows.flatMap((row, rowIndex) => list(`${blockPath}.rows[${rowIndex}]`, row));
        default:
          return [];
      }
    }),
  ];
}

/** The section anchors a page renders that prose may link to. */
function linkableSections(document: CatalogDocument): ReadonlySet<string> {
  return new Set([
    ...(document.sections?.pageSections ?? []),
    ...(document.sections?.required.relatedPatterns ? ["relatedPatterns"] : []),
    ...(document.guide
      ? [
          "usage",
          ...document.guide.blocks.flatMap((block) =>
            block.kind === "heading" ? [catalogSectionId(block.text)] : [],
          ),
        ]
      : []),
  ]);
}

function validateText(
  text: string,
  path: string,
  ownerIds: readonly string[],
  documents: ReadonlyMap<string, CatalogDocument>,
  issues: CatalogValidationIssue[],
): void {
  const linked = new Set<string>();

  for (const part of parseCatalogText(text)) {
    if (part.kind === "external-link") {
      if (!part.href.startsWith("https://")) {
        addIssue(
          issues,
          "invalid-link",
          path,
          `"${part.href}" must be an https URL or a document ID`,
        );
      }
      continue;
    }
    if (part.kind !== "document-link") continue;

    const target = documents.get(part.documentId);
    if (!ID_PATTERN.test(part.documentId) || !target) {
      addIssue(
        issues,
        "unknown-document-reference",
        path,
        `links to unregistered document "${part.documentId}"`,
      );
    } else if (ownerIds.includes(part.documentId)) {
      addIssue(issues, "invalid-link", path, `links to its own page "${part.documentId}"`);
    } else if (linked.has(part.documentId)) {
      addIssue(
        issues,
        "invalid-link",
        path,
        `links "${part.documentId}" more than once; link the first mention`,
      );
    } else if (part.section !== undefined && !linkableSections(target).has(part.section)) {
      addIssue(
        issues,
        "invalid-link",
        path,
        `"${part.documentId}" has no section "${part.section}"`,
      );
    }
    linked.add(part.documentId);
  }
}

/** Checks every link in rendered catalogue prose resolves to another registered page and section. */
export function validateCatalogLinks(
  registry: CatalogRegistryInput,
  issues: CatalogValidationIssue[],
): void {
  const documents = new Map(
    registry.documents
      .filter((document) => document && typeof document === "object")
      .map((document) => [document.id, document]),
  );

  registry.documents.forEach((document, index) => {
    if (!document || typeof document !== "object") return;
    for (const [path, text] of documentProse(document, `documents[${index}]`)) {
      if (typeof text === "string") validateText(text, path, [document.id], documents, issues);
    }
  });

  registry.fixtures.forEach((fixture, index) => {
    if (typeof fixture?.description !== "string") return;
    const ownerIds = registry.documents
      .filter((document) => document?.fixtureIds?.includes(fixture.id))
      .map((document) => document.id);
    validateText(
      fixture.description,
      `fixtures[${index}].description`,
      ownerIds,
      documents,
      issues,
    );
  });
}
