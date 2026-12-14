import { Tooltip } from "@base-ui/react/tooltip";
import { useId, useState, type FocusEvent, type PointerEvent, type ReactNode } from "react";
import { tv } from "../../foundations/variants";

const chartTooltip = tv({
  slots: {
    positioner: "paper-chart-tooltip__positioner z-popover",
    // Inverted: ink with paper text, so it reads as floating over the chart in either theme. The floating lift is a
    // filter, which the arrow casts too; it uses the ink's own colour to stay visible on a dark page.
    popup: [
      "paper-chart-tooltip pointer-events-none relative whitespace-nowrap rounded-chip bg-ink px-2 py-1 drop-shadow-inverted",
      "font-body text-metadata leading-150 text-paper tabular-nums",
      "forced-colors:border forced-colors:border-solid forced-colors:border-forced-ink forced-colors:drop-shadow-none",
    ],
    arrow: "paper-chart-tooltip__arrow flex data-[side=bottom]:bottom-full data-[side=bottom]:rotate-flip data-[side=top]:top-full",
    arrowShape: "fill-ink forced-colors:fill-forced-ink",
  },
});

const slots = chartTooltip();

interface Active<T> {
  readonly target: Element;
  readonly anchor: Element;
  readonly value: T;
}

/**
 * One tooltip for a set of chart marks. It follows the mark under the pointer and the focused mark, and stays on a
 * tapped mark until the next tap elsewhere. Spread `targetProps(value)` on each mark and render one `ChartTooltip`
 * with this hook's result. `anchorFor` picks the part of a mark the tooltip points at, such as the top of a bar.
 */
export function useChartTooltip<T>(anchorFor: (target: Element) => Element = (target) => target) {
  const id = useId();
  const [active, setActive] = useState<Active<T> | null>(null);
  const show = (target: Element, value: T) => setActive({ target, anchor: anchorFor(target), value });
  const hide = (target: Element) => setActive((current) => (current?.target === target ? null : current));
  return {
    active,
    close: () => setActive(null),
    /** Whether a node is one of this tooltip's marks. */
    owns: (node: unknown) => node instanceof Element && node.closest(`[data-chart-tooltip="${id}"]`) !== null,
    targetProps: (value: T) => ({
      "data-chart-tooltip": id,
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
export function ChartTooltip<T>({ tooltip, children }: {
  readonly tooltip: ReturnType<typeof useChartTooltip<T>>;
  readonly children: ReactNode;
}) {
  const anchor = tooltip.active?.anchor ?? null;
  return (
    <Tooltip.Root
      open={anchor !== null}
      onOpenChange={(open, details) => {
        // A press on another of the marks moves the tooltip there itself.
        if (!open && !(details.reason === "outside-press" && tooltip.owns(details.event.target))) tooltip.close();
      }}
    >
      <Tooltip.Portal container={anchor?.ownerDocument.body}>
        <Tooltip.Positioner anchor={anchor} side="top" sideOffset={8} collisionPadding={8} className={slots.positioner()}>
          <Tooltip.Popup role="tooltip" className={slots.popup()}>
            {children}
            <Tooltip.Arrow className={slots.arrow()}>
              <svg width="10" height="5" viewBox="0 0 10 5" aria-hidden="true">
                <path d="M0 0h10L5 5z" className={slots.arrowShape()} />
              </svg>
            </Tooltip.Arrow>
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
