import { Tooltip } from "@base-ui/react/tooltip";
import { useState, type FocusEvent, type PointerEvent, type ReactNode } from "react";
import { tv } from "../../foundations/variants";

const chartTooltip = tv({
  slots: {
    positioner: "paper-chart-tooltip__positioner z-popover",
    popup: [
      "paper-chart-tooltip pointer-events-none whitespace-nowrap border border-rule-strong bg-overlay px-2 py-1",
      "font-body text-metadata leading-150 text-ink tabular-nums",
    ],
  },
});

const slots = chartTooltip();

interface Active<T> {
  readonly target: Element;
  readonly anchor: Element;
  readonly value: T;
}

/**
 * One tooltip for all of a chart's marks. It follows the mark under the pointer and the focused mark, and stays on a
 * tapped mark until the next tap elsewhere. Spread `targetProps(value)` on each mark and render one `ChartTooltip`.
 * `anchorFor` picks the part of a mark the tooltip points at, such as the top of a bar.
 */
export function useChartTooltip<T>(anchorFor: (target: Element) => Element = (target) => target) {
  const [active, setActive] = useState<Active<T> | null>(null);
  const show = (target: Element, value: T) => setActive({ target, anchor: anchorFor(target), value });
  const hide = (target: Element) => setActive((current) => (current?.target === target ? null : current));
  return {
    active,
    close: () => setActive(null),
    targetProps: (value: T) => ({
      onPointerEnter: (event: PointerEvent<Element>) => show(event.currentTarget, value),
      onPointerLeave: (event: PointerEvent<Element>) => {
        if (event.pointerType !== "touch") hide(event.currentTarget);
      },
      onFocus: (event: FocusEvent<Element>) => show(event.currentTarget, value),
      onBlur: (event: FocusEvent<Element>) => hide(event.currentTarget),
    }),
  };
}

/**
 * Paper's tooltip for a chart mark. It renders in a portal on the mark's document, so a scrolling chart cannot clip it,
 * and moves to stay on screen. Marks carry the same text as their accessible name, so it repeats them visually only.
 */
export function ChartTooltip({ anchor, onClose, children }: {
  readonly anchor: Element | null;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Tooltip.Root
      open={anchor !== null}
      onOpenChange={(open, details) => {
        // A press on another of the chart's marks moves the tooltip there itself.
        const onChart = details.reason === "outside-press" && anchor?.closest("svg")?.contains(details.event.target as Node);
        if (!open && !onChart) onClose();
      }}
    >
      <Tooltip.Portal container={anchor?.ownerDocument.body}>
        <Tooltip.Positioner anchor={anchor} side="top" sideOffset={6} collisionPadding={8} className={slots.positioner()}>
          <Tooltip.Popup role="tooltip" className={slots.popup()}>{children}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
