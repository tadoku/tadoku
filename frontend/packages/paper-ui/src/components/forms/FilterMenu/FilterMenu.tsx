import { Menu } from "@base-ui/react/menu";
import { flushSync } from "react-dom";
import { forwardRef, useId, useImperativeHandle, useRef, useState, type ReactElement, type ReactNode } from "react";
import { FunnelIcon } from "@heroicons/react/24/outline";
import { CheckIcon, ChevronDownIcon, iconClassName } from "../../../icons";
import { forcedHighlight, motion, surface } from "../../../foundations/recipes";
import { cn, tv } from "../../../foundations/variants";
import { Button, buttonClassName } from "../../actions/Button";
import { Drawer } from "../../overlays/Drawer/Drawer";

const filterMenu = tv({
  slots: {
    root: "paper-filter-menu inline-flex",
    trigger: "paper-filter-menu__trigger",
    selected: "bg-action-soft border-action not-disabled:not-aria-disabled:hover:border-action data-popup-open:border-action",
    positioner: "paper-filter-menu__positioner z-menu outline-none",
    // The scroll padding keeps a focused value clear of the pinned footer.
    popup: [
      "paper-filter-menu__popup max-h-(--available-height) w-filter-menu scroll-pb-12 overflow-y-auto",
      motion({ enter: "pop" }),
    ],
    section: "paper-filter-menu__section border-b border-rule-subtle py-1.5",
    header: "paper-filter-menu__header flex items-center justify-between gap-inline px-field-x pb-1 pt-1.5",
    label: "paper-filter-menu__label m-0 text-xs font-bold uppercase tracking-label text-muted",
    clear: [
      "paper-filter-menu__clear cursor-pointer border-0 bg-transparent p-0 text-fine font-semibold text-link",
      "underline underline-offset-link hover:text-link-hover",
      "data-highlighted:text-link-hover data-highlighted:decoration-hover",
      ...forcedHighlight,
      "focus-visible:outline-ring focus-visible:outline-focus",
    ],
    item: [
      "paper-filter-menu__item flex min-h-control cursor-default select-none items-center gap-inline",
      "px-field-x py-1.5 text-ui data-highlighted:bg-action-soft data-disabled:opacity-faded",
      "focus-visible:-outline-offset-ring",
      ...forcedHighlight,
    ],
    box: [
      "paper-filter-menu__box grid size-check flex-none place-items-center border border-field-edge bg-field",
      "text-on-action forced-colors:border-current forced-colors:bg-transparent forced-colors:text-inherit",
    ],
    boxChecked: "border-action bg-action",
    value: "paper-filter-menu__value min-w-0 flex-auto wrap-anywhere",
    points: "paper-filter-menu__points flex-none text-sm tabular-nums text-muted forced-colors:text-inherit",
    more: "paper-filter-menu__more text-sm font-semibold text-link",
    footer: [
      "paper-filter-menu__footer sticky bottom-0 -mt-px flex items-center justify-between gap-inline",
      "border-t border-rule-subtle bg-overlay px-field-x py-2",
      "text-sm text-muted",
    ],
    sheetSection: "paper-filter-menu__sheet-section border-b border-rule-subtle py-3 first:pt-0 last:border-b-0",
    sheetItem: [
      "paper-filter-menu__sheet-item flex min-h-12 cursor-pointer items-center gap-inline text-base",
      "has-disabled:cursor-default has-disabled:opacity-faded",
    ],
    sheetInput: "size-check flex-none accent-action focus-visible:outline-ring focus-visible:outline-offset-ring",
    sheetFooter: "flex w-full items-center justify-between gap-inline",
  },
});

const slots = filterMenu();
const popupClassName = cn(surface({ tone: "overlay", elevation: "floating" }), slots.popup());
const pointsFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

export interface FilterMenuValue {
  readonly value: string;
  readonly label: string;
  /**
   * Points the value would still match under the other filters. Values without points stay in place, disabled unless
   * chosen, so choosing a value never moves the others.
   */
  readonly points: number;
}

export interface FilterMenuSection {
  readonly id: string;
  readonly label: string;
  readonly values: readonly FilterMenuValue[];
  readonly selected: readonly string[];
}

export interface FilterMenuProps {
  /** One section per filter. Values within a section combine with "or"; sections combine with "and". */
  readonly sections: readonly FilterMenuSection[];
  readonly onChange: (sectionId: string, selected: readonly string[]) => void;
  /** Clears every section. The menu closes and focus returns to its trigger. */
  readonly onClear: () => void;
  /** The current result, such as "83 logs". The phone sheet's button reads "Show {resultLabel}". */
  readonly resultLabel: string;
  /** Values listed before "Show all"; defaults to 6 in the menu and 8 in the phone sheet. */
  readonly visibleCount?: number;
  /** Show the count alongside separate applied filters, or supply labels for a self-contained menu. */
  readonly selection?: "count" | readonly string[];
  readonly label?: string;
  /** Called when the menu or the phone sheet opens or closes, for example to load the values' points on demand. */
  readonly onOpenChange?: (open: boolean) => void;
  /** The values' points are still loading: the menu says so above the sections. */
  readonly loading?: boolean;
}

/** Focuses the visible trigger, for example after Clear all in AppliedFilters removes the focused control. */
export interface FilterMenuHandle {
  readonly focus: () => void;
}

function shown(section: FilterMenuSection, count: number, expanded: boolean) {
  if (expanded) return section.values;
  return section.values.filter((value, index) => index < count || section.selected.includes(value.value));
}

const inapplicable = (section: FilterMenuSection, value: FilterMenuValue) =>
  value.points <= 0 && !section.selected.includes(value.value);

function toggled(section: FilterMenuSection, value: string, checked: boolean) {
  const rest = section.selected.filter((item) => item !== value);
  return checked ? [...rest, value] : rest;
}

function useSections(visibleCount: number, onChange: FilterMenuProps["onChange"]) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const expand = (id: string) => setExpanded((current) => new Set(current).add(id));
  const valuesFor = (section: FilterMenuSection) => shown(section, visibleCount, expanded.has(section.id));

  // Move focus before the action disappears, in its own commit: Base UI focuses its active row by index, and the
  // changes that follow shift the indices. Both presentations list their checkboxes in section order.
  function focusValue(action: HTMLElement, index: number) {
    const boxes = '[role="menuitemcheckbox"], input[type="checkbox"]';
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
    let last = Math.min(values.length, visibleCount) - 1;
    while (last >= 0 && inapplicable(section, values[last])) last--;
    focusValue(action, last < 0 ? values.findIndex((value) => !inapplicable(section, value)) : last);
    expand(section.id);
  }

  function clear(action: HTMLElement, section: FilterMenuSection) {
    const values = valuesFor(section);
    // A zero-point selection becomes disabled or disappears when cleared.
    const checked = values.findIndex((value) => value.points > 0 && section.selected.includes(value.value));
    const target = checked < 0 ? values.findIndex((value) => value.points > 0) : checked;
    focusValue(action, target);
    // A selected value beyond the cutoff was visible only because it was checked.
    if (target >= visibleCount) expand(section.id);
    onChange(section.id, []);
  }

  return { valuesFor, showAll, clear };
}

function TriggerContent({ label, count }: { readonly label: string; readonly count: number }) {
  return (
    <>
      <span>{count ? `${label} (${count})` : label}</span>
      <ChevronDownIcon className={iconClassName("compact")} aria-hidden="true" />
    </>
  );
}

/**
 * The Filters button opens a menu from the tablet breakpoint up. Below it, the sheet is full-screen by default
 * or a bottom sheet when `selection` lists labels. The screen filters the results, keeps the selection in the
 * address and resets pagination.
 */
export const FilterMenu = forwardRef<FilterMenuHandle, FilterMenuProps>(function FilterMenu(
  { sections, onChange, onClear, resultLabel, visibleCount, selection = "count", label = "Filters", onOpenChange, loading = false },
  ref,
) {
  const selectionLabels = selection === "count" ? undefined : selection;
  const root = useRef<HTMLSpanElement>(null);
  useImperativeHandle(ref, () => ({
    focus: () => {
      const triggers = Array.from(root.current?.querySelectorAll<HTMLElement>(".paper-filter-menu__trigger") ?? []);
      (triggers.find((trigger) => trigger.getClientRects().length > 0) ?? triggers[0])?.focus();
    },
  }));
  const count = sections.reduce((total, section) => total + section.selected.length, 0);
  const triggerClassName = (presentation: "menu" | "sheet") =>
    buttonClassName({
      variant: "ghost",
      className: cn(
        slots.trigger(),
        `paper-filter-menu__trigger--${presentation}`,
        presentation === "menu" ? "max-tablet:hidden" : "tablet:hidden",
        selectionLabels ? "min-w-0 max-w-full px-1.5 whitespace-nowrap" : undefined,
        count ? (selectionLabels ? "text-link" : slots.selected()) : undefined,
      ),
    });
  const trigger = selectionLabels ? (
    <>
      <FunnelIcon className={iconClassName("compact")} aria-hidden="true" />
      <span className="sr-only">{count ? `${label}, ${count} selected: ${selectionLabels.join(", ")}` : label}</span>
      <span aria-hidden="true" className="truncate">{count ? selectionLabels.slice(0, 2).join(", ") : label}</span>
      {count > 2 ? <span aria-hidden="true" className="flex-none tabular-nums">+{count - 2}</span> : null}
      <ChevronDownIcon className={iconClassName("compact")} aria-hidden="true" />
    </>
  ) : <TriggerContent label={label} count={count} />;
  const shared = { sections: sections.filter((section) => section.values.length > 0), onChange, onClear, resultLabel, count, onOpenChange, loading };

  return (
    <span ref={root} className={slots.root({ className: selectionLabels ? "min-w-0 tablet:max-w-filter-trigger" : undefined })}>
      <DesktopMenu
        {...shared}
        resultLabel={selectionLabels && count ? `${count} selected · ${resultLabel}` : resultLabel}
        visibleCount={visibleCount ?? 6}
        trigger={trigger}
        triggerClassName={triggerClassName("menu")}
      />
      <PhoneSheet
        {...shared}
        visibleCount={visibleCount ?? 8}
        bottom={Boolean(selectionLabels)}
        title={label}
        trigger={
          <button type="button" className={triggerClassName("sheet")}>
            {trigger}
          </button>
        }
      />
    </span>
  );
});

interface PresentationProps {
  readonly sections: readonly FilterMenuSection[];
  readonly onChange: FilterMenuProps["onChange"];
  readonly onClear: FilterMenuProps["onClear"];
  readonly resultLabel: string;
  readonly count: number;
  readonly visibleCount: number;
  readonly onOpenChange: FilterMenuProps["onOpenChange"];
  readonly loading: boolean;
}

function Loading({ className }: { readonly className?: string }) {
  return <p role="status" className={cn("m-0 py-2 text-sm text-muted", className)}>Loading…</p>;
}

function DesktopMenu({
  sections,
  onChange,
  onClear,
  resultLabel,
  count,
  visibleCount,
  onOpenChange,
  loading,
  trigger,
  triggerClassName,
}: PresentationProps & { readonly trigger: ReactNode; readonly triggerClassName: string }) {
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null);
  const { valuesFor, showAll, clear } = useSections(visibleCount, onChange);

  // Removing Clear shifts the checkbox indices. Once Base UI has rebuilt the list, let it pick up
  // the focused row's new index so ArrowDown doesn't skip the next value.
  function syncMenuFocus(menu: HTMLElement | null) {
    const item = menu?.querySelector<HTMLElement>('[role="menuitemcheckbox"]:focus');
    if (!menu || !item) return;
    queueMicrotask(() => {
      if (item.matches(":focus") && !item.hasAttribute("data-highlighted")) {
        menu.focus({ preventScroll: true });
        item.focus();
      }
    });
  }

  return (
    <Menu.Root onOpenChange={(open) => onOpenChange?.(open)}>
      <Menu.Trigger
        ref={(node: HTMLElement | null) => {
          if (node && node.ownerDocument.body !== portalContainer) setPortalContainer(node.ownerDocument.body);
        }}
        className={triggerClassName}
      >
        {trigger}
      </Menu.Trigger>
      <Menu.Portal container={portalContainer}>
        <Menu.Positioner className={slots.positioner()} sideOffset={6} align="end">
          <Menu.Popup className={popupClassName} ref={syncMenuFocus} data-keeps-focus>
            {loading ? <Loading className="px-field-x" /> : null}
            {sections.map((section) => {
              const values = valuesFor(section);
              return (
                <Menu.Group key={section.id} className={slots.section()}>
                  <div className={slots.header()}>
                    <Menu.GroupLabel className={slots.label()}>{section.label}</Menu.GroupLabel>
                    {section.selected.length ? (
                      <Menu.Item
                        className={slots.clear()}
                        closeOnClick={false}
                        aria-label={`Clear ${section.label}`}
                        onClick={(event) => {
                          event.preventBaseUIHandler();
                          clear(event.currentTarget, section);
                        }}
                      >
                        Clear
                      </Menu.Item>
                    ) : null}
                  </div>
                  {values.map((value) => {
                    const checked = section.selected.includes(value.value);
                    return (
                      <Menu.CheckboxItem
                        key={value.value}
                        className={slots.item()}
                        checked={checked}
                        disabled={inapplicable(section, value)}
                        onCheckedChange={(next) => onChange(section.id, toggled(section, value.value, next))}
                      >
                        <span className={slots.box({ className: checked ? slots.boxChecked() : undefined })}>
                          <Menu.CheckboxItemIndicator className="grid place-items-center">
                            <CheckIcon className="size-3.5" aria-hidden="true" />
                          </Menu.CheckboxItemIndicator>
                        </span>
                        <span className={slots.value()}>{value.label}</span>
                        <span className={slots.points()}>{pointsFormat.format(value.points)}</span>
                      </Menu.CheckboxItem>
                    );
                  })}
                  {values.length < section.values.length ? (
                    <Menu.Item
                      className={slots.item({ className: slots.more() })}
                      closeOnClick={false}
                      onClick={(event) => {
                        event.preventBaseUIHandler();
                        showAll(event.currentTarget, section);
                      }}
                    >
                      Show all {section.values.length}
                    </Menu.Item>
                  ) : null}
                </Menu.Group>
              );
            })}
            <div className={slots.footer()}>
              <span role="status">{resultLabel}</span>
              {count ? (
                <Menu.Item className={slots.clear()} onClick={onClear}>
                  Clear all
                </Menu.Item>
              ) : null}
            </div>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

function PhoneSheet({
  sections,
  onChange,
  onClear,
  resultLabel,
  count,
  visibleCount,
  onOpenChange,
  loading,
  title,
  bottom,
  trigger,
}: PresentationProps & { readonly title: string; readonly bottom: boolean; readonly trigger: ReactElement }) {
  const [open, setOpen] = useState(false);
  const change = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };
  const { valuesFor, showAll, clear } = useSections(visibleCount, onChange);
  const id = useId();

  return (
    <Drawer
      placement={bottom ? "bottom" : "end"}
      size={bottom ? "default" : "full"}
      open={open}
      onOpenChange={change}
      trigger={trigger}
      title={bottom && count ? <>{title} <small className="text-sm text-muted">{count} selected</small></> : title}
      closeLabel={`Close ${title.toLocaleLowerCase()}`}
      footer={
        <div className={slots.sheetFooter()}>
          {count ? (
            <Button
              variant="link"
              className="min-h-target"
              onClick={() => {
                onClear();
                change(false);
              }}
            >
              Clear all
            </Button>
          ) : <span />}
          <Button onClick={() => change(false)}>Show {resultLabel}</Button>
        </div>
      }
    >
      {loading ? <Loading /> : null}
      {sections.map((section) => {
        const values = valuesFor(section);
        const labelId = `${id}-${section.id}`;
        return (
          <div key={section.id} role="group" aria-labelledby={labelId} className={slots.sheetSection()} data-keeps-focus>
            <div className={slots.header({ className: "box-content min-h-target px-0" })}>
              <p id={labelId} className={slots.label()}>{section.label}</p>
              {section.selected.length ? (
                <button
                  type="button"
                  className={slots.clear({ className: "min-h-target" })}
                  aria-label={`Clear ${section.label}`}
                  onClick={(event) => clear(event.currentTarget, section)}
                >
                  Clear
                </button>
              ) : null}
            </div>
            {values.map((value) => (
              <label key={value.value} className={slots.sheetItem()}>
                <input
                  type="checkbox"
                  className={slots.sheetInput()}
                  checked={section.selected.includes(value.value)}
                  disabled={inapplicable(section, value)}
                  onChange={(event) => onChange(section.id, toggled(section, value.value, event.target.checked))}
                />
                <span className={slots.value()}>{value.label}</span>
                <span className={slots.points()}>{pointsFormat.format(value.points)}</span>
              </label>
            ))}
            {values.length < section.values.length ? (
              <Button variant="link" className="min-h-12" onClick={(event) => showAll(event.currentTarget, section)}>
                Show all {section.values.length}
              </Button>
            ) : null}
          </div>
        );
      })}
    </Drawer>
  );
}
