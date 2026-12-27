import { useState } from "react";
import { vi } from "vitest";
import { FilterMenu, type FilterMenuSection } from "./FilterMenu";

const tags = ["audiobook", "dense", "fiction", "manga", "news", "podcast", "graded", "novel", "drama"];

export const baseSections: readonly FilterMenuSection[] = [
  {
    id: "activity",
    label: "Activity",
    values: [
      { value: "reading", label: "Reading", points: 1240.5 },
      { value: "listening", label: "Listening", points: 830 },
      { value: "speaking", label: "Speaking", points: 0 },
    ],
    selected: [],
  },
  {
    id: "tag",
    label: "Tags",
    values: tags.map((tag, index) => ({ value: tag, label: tag, points: 100 - index })),
    selected: [],
  },
];

export const noPoints: FilterMenuSection = {
  id: "language",
  label: "Language",
  values: [{ value: "jpn", label: "Japanese", points: 0 }],
  selected: ["jpn"],
};

export const hiddenChoices = {
  ...baseSections[1],
  values: baseSections[1].values.map((value, index) => ({ ...value, points: index < 8 ? 0 : 1 })),
};

export function Controlled({
  sections = baseSections,
  onChange = vi.fn(),
  onClear = vi.fn(),
  defer,
}: {
  sections?: readonly FilterMenuSection[];
  onChange?: (sectionId: string, values: readonly string[]) => void;
  onClear?: () => void;
  /** Receives each selection change to apply later, as when a route has to load first. Without it they apply at once. */
  defer?: (apply: () => void) => void;
}) {
  const [selected, setSelected] = useState<Record<string, readonly string[]>>(
    Object.fromEntries(sections.map((section) => [section.id, section.selected])),
  );
  const count = Object.values(selected).flat().length;
  return (
    <FilterMenu
      sections={sections.map((section) => ({ ...section, selected: selected[section.id] ?? [] }))}
      onChange={(sectionId, values) => {
        onChange(sectionId, values);
        const apply = () => setSelected((current) => ({ ...current, [sectionId]: values }));
        if (defer) defer(apply);
        else apply();
      }}
      onClear={() => {
        onClear();
        setSelected({});
      }}
      resultLabel={`${83 - count} logs`}
    />
  );
}

const eleven = [...tags, "essay", "lyrics"];
export const many: FilterMenuSection = {
  id: "tag",
  label: "Tags",
  values: eleven.map((tag, index) => ({ value: tag, label: tag, points: 100 - index })),
  selected: ["lyrics"],
};

export const menuTrigger = () =>
  document.querySelector<HTMLElement>(".paper-filter-menu__trigger--menu")!;
export const sheetTrigger = () =>
  document.querySelector<HTMLElement>(".paper-filter-menu__trigger--sheet")!;
