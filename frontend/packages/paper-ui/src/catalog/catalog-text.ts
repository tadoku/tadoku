/** One run of catalogue prose, as `parseCatalogText` splits it. */
export type CatalogTextPart =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "code"; readonly text: string }
  | { readonly kind: "external-link"; readonly label: string; readonly href: string }
  | {
      readonly kind: "document-link";
      readonly label: string;
      readonly documentId: string;
      readonly section?: string;
    };

const LINK = /\[([^\]]+)\]\(([^)\s]+)\)/gu;

function parseLinks(text: string): CatalogTextPart[] {
  const parts: CatalogTextPart[] = [];
  let index = 0;

  for (const match of text.matchAll(LINK)) {
    const [whole, label = "", target = ""] = match;
    if (match.index > index) parts.push({ kind: "text", text: text.slice(index, match.index) });
    index = match.index + whole.length;

    if (/^[a-z][a-z0-9+.-]*:|^\//u.test(target)) {
      parts.push({ kind: "external-link", label, href: target });
      continue;
    }
    const [documentId = "", section] = target.split("#", 2);
    parts.push(
      section === undefined
        ? { kind: "document-link", label, documentId }
        : { kind: "document-link", label, documentId, section },
    );
  }

  if (index < text.length) parts.push({ kind: "text", text: text.slice(index) });
  return parts;
}

/**
 * Splits catalogue prose into text, `code` spans, [label](https://…) links and
 * [label](document.id) or [label](document.id#section) links to catalogue pages.
 * Links inside code spans stay code.
 */
export function parseCatalogText(text: string): CatalogTextPart[] {
  return text
    .split("`")
    .flatMap((part, index) =>
      index % 2 ? [{ kind: "code", text: part } as const] : parseLinks(part),
    );
}

/** The anchor a guide heading renders with, so [label](document.id#anchor) can target it. */
export function catalogSectionId(heading: string): string {
  return heading
    .toLocaleLowerCase("en")
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-|-$/gu, "");
}
