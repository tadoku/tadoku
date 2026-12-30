import { useState } from "react";
import { flushSync } from "react-dom";
import type { FilterMenuProps, FilterMenuSection, FilterMenuValue } from "./FilterMenu";

const boxes = '[role="menuitemcheckbox"], input[type="checkbox"]';

function shown(section: FilterMenuSection, count: number, expanded: boolean) {
  if (expanded) return section.values;
  return section.values.filter((value, index) => index < count || section.selected.includes(value.value));
}

export const full = (section: FilterMenuSection) => section.max !== undefined && section.selected.length >= section.max;

export const inapplicable = (section: FilterMenuSection, value: FilterMenuValue) =>
  (value.points <= 0 || full(section)) && !section.selected.includes(value.value);

export function useSections(visibleCount: number, onChange: FilterMenuProps["onChange"]) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const expand = (id: string) => setExpanded((current) => new Set(current).add(id));
  const valuesFor = (section: FilterMenuSection) => shown(section, visibleCount, expanded.has(section.id));

  // Move focus before the action disappears, in its own commit: Base UI focuses its active row by index, and the
  // changes that follow shift the indices. Both presentations list their checkboxes in section order.
  function focusValue(action: HTMLElement, index: number) {
    const group = action.closest('[role="group"]');
    const popup = action.closest<HTMLElement>('[role="menu"], [role="dialog"]');
    // With no value of its own to stay on, focus goes to the nearest enabled value of another section.
    const others = [...(popup?.querySelectorAll<HTMLElement>(boxes) ?? [])].filter(
      (box) => !group?.contains(box) && !box.matches(':disabled, [aria-disabled="true"]'),
    );
    const after = others.find((box) => action.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING);
    const target = group?.querySelectorAll<HTMLElement>(boxes)[index] ?? after ?? others[others.length - 1] ?? popup;
    flushSync(() => target?.focus());
  }

  function showAll(action: HTMLElement, section: FilterMenuSection) {
    const values = valuesFor(section);
    // The last of the first values, so the next key reaches the revealed ones. Chosen values follow those.
    let last = -1;
    for (const [index, value] of values.entries()) {
      if (index >= visibleCount) break;
      if (!inapplicable(section, value)) last = index;
    }
    if (last < 0) {
      const first = section.values.findIndex((value) => !inapplicable(section, value));
      const group = action.closest('[role="group"]');
      if (first >= 0 && group) {
        // The first usable choice may not exist in the DOM until the section expands.
        flushSync(() => expand(section.id));
        group.querySelectorAll<HTMLElement>(boxes)[first]?.focus();
        return;
      }
    }
    focusValue(action, last);
    expand(section.id);
  }

  function clear(action: HTMLElement, section: FilterMenuSection) {
    const values = valuesFor(section);
    // A zero-point selection becomes disabled or disappears when cleared. In a full section, the other values stay
    // disabled until the change applies.
    const checked = values.findIndex((value) => value.points > 0 && section.selected.includes(value.value));
    const target = checked < 0 ? values.findIndex((value) => value.points > 0 && !inapplicable(section, value)) : checked;
    focusValue(action, target);
    // A selected value beyond the cutoff was visible only because it was checked.
    if (target >= visibleCount) expand(section.id);
    onChange(section.id, []);
  }

  function toggle(action: HTMLElement, section: FilterMenuSection, value: FilterMenuValue, checked: boolean) {
    const rest = section.selected.filter((item) => item !== value.value);
    // An over-limit selection can leave the unchecked row disabled. Move before the browser drops focus.
    if (!checked && section.max !== undefined && rest.length >= section.max) {
      const values = valuesFor(section);
      const from = values.indexOf(value);
      let target = -1;
      for (const [index, item] of values.entries()) {
        if (!rest.includes(item.value)) continue;
        target = index;
        if (index > from) break;
      }
      focusValue(action, target);
    }
    if (!checked && section.values.indexOf(value) >= visibleCount) expand(section.id);
    onChange(section.id, checked ? [...rest, value.value] : rest);
  }

  return { valuesFor, showAll, clear, toggle, expanded };
}
