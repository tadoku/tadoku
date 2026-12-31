import { catalogSectionId, parseCatalogText } from "./catalog-text";
import type { CatalogDocument, CatalogRegistryInput, CatalogValidationIssue } from "./schema";
import { addIssue, ID_PATTERN } from "./validation-primitives";

/** Each text with the rendered section it belongs to; a page is linked at its first mention in a section. */
type Prose = readonly (readonly [path: string, text: string, section: string])[];

function list(path: string, texts: readonly string[] | undefined, section = path): Prose {
  return (texts ?? []).map((text, index) => [`${path}[${index}]`, text, section] as const);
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
      (prop, index) => [`${path}.api.props[${index}].description`, prop.description, `${path}.api.props`] as const,
    ),
    ...Object.entries(sections?.required ?? {}).flatMap(([key, section]) =>
      list(`${path}.sections.required.${key}.content`, section?.content),
    ),
    ...guideProse(guide?.blocks ?? [], `${path}.guide`),
  ];
}

/** Guide blocks, where each heading starts a new section and each table row is one. */
function guideProse(blocks: NonNullable<CatalogDocument["guide"]>["blocks"], path: string): Prose {
  let section = `${path}#0`;
  return blocks.flatMap((block, index): Prose => {
    const blockPath = `${path}.blocks[${index}]`;
    switch (block.kind) { // incomplete-switches: guideProse
      case "heading":
        section = `${path}#${index}`;
        return [];
      case "paragraph":
        return [[`${blockPath}.text`, block.text, section]];
      case "steps":
        return block.steps.map((step, stepIndex) => [`${blockPath}.steps[${stepIndex}].text`, step.text, section]);
      case "table":
        // A table row is read on its own, as a changelog entry is, so each row is its own section.
        return block.rows.flatMap((row, rowIndex) => list(`${blockPath}.rows[${rowIndex}]`, row));
      default:
        return [];
    }
  });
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
  linked: Set<string>,
): void {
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
        `links "${part.documentId}" more than once in this section; link the first mention`,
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
    const sections = new Map<string, Set<string>>();
    for (const [path, text, section] of documentProse(document, `documents[${index}]`)) {
      if (!sections.has(section)) sections.set(section, new Set());
      if (typeof text === "string") {
        validateText(text, path, [document.id], documents, issues, sections.get(section)!);
      }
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
      new Set(),
    );
  });
}
