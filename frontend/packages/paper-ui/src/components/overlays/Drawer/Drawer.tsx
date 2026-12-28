import { Dialog } from "@base-ui/react/dialog";
import {
  useRef,
  useState,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { XMarkIcon, iconClassName } from "../../../icons";
import { buttonClassName } from "../../actions/Button";
import { motion, surface } from "../../../foundations/recipes";
import { cn, tv } from "../../../foundations/variants";

const timing = "duration-deliberate data-ending-style:duration-standard";

const drawer = tv({
  slots: {
    backdrop: [
      "paper-drawer__backdrop fixed inset-0 z-backdrop bg-scrim opacity-full",
      motion({ className: timing }),
      "forced-colors:bg-forced-scrim forced-colors:forced-color-adjust-none",
    ],
    viewport: "paper-drawer__viewport pointer-events-none fixed inset-0 z-dialog flex",
    popup: [
      "paper-drawer pointer-events-auto flex h-full w-drawer flex-col overflow-hidden pb-safe-bottom",
      "font-body text-body leading-body text-ink transition-enter ease-sheet",
      timing,
      "motion-reduce:data-starting-style:opacity-0 motion-reduce:data-ending-style:opacity-0",
      "forced-colors:border-forced-ink",
    ],
    header: [
      "paper-drawer__header flex flex-none items-start justify-between gap-inline border-b border-rule-subtle p-field-x",
    ],
    heading: "paper-drawer__heading min-w-0",
    title: "paper-drawer__title m-0 font-display text-section leading-section font-bold",
    description: "paper-drawer__description mb-0 mt-1.5 text-muted",
    close: "paper-drawer__close w-control flex-none px-0",
    body: "paper-drawer__body min-h-0 flex-auto overflow-y-auto overscroll-contain p-field-x",
    footer: "paper-drawer__footer flex flex-none justify-end gap-inline border-t border-rule-subtle p-field-x",
  },
  variants: {
    placement: {
      bottom: {
        viewport: "items-end",
        popup: "h-auto max-h-5/6 w-full border-x-0 border-b-0 data-starting-style:translate-y-sheet data-ending-style:translate-y-sheet",
        // A full-width sheet keeps the page's side gutter, so its content lines up with the page behind it.
        header: "touch-none px-gutter select-none",
        body: "px-gutter",
        footer: "px-gutter pb-5",
      },
      start: {
        viewport: "justify-start pt-safe-top px-safe-side",
        popup: [
          "border-y-0 border-s-0 data-starting-style:-translate-x-sheet data-ending-style:-translate-x-sheet",
          "rtl:data-starting-style:translate-x-sheet rtl:data-ending-style:translate-x-sheet",
        ],
      },
      end: {
        viewport: "justify-end pt-safe-top px-safe-side",
        popup: [
          "border-y-0 border-e-0 data-starting-style:translate-x-sheet data-ending-style:translate-x-sheet",
          "rtl:data-starting-style:-translate-x-sheet rtl:data-ending-style:-translate-x-sheet",
        ],
      },
    },
    size: {
      default: {},
      full: {
        popup: "max-tablet:w-full max-tablet:border-0 max-tablet:shadow-none",
      },
    },
  },
});

export const DRAWER_PLACEMENTS = ["start", "end", "bottom"] as const;

export type DrawerPlacement = (typeof DRAWER_PLACEMENTS)[number];

export const DRAWER_SIZES = ["default", "full"] as const;

export type DrawerSize = (typeof DRAWER_SIZES)[number];

interface DrawerContentProps {
  /** A visible title that supplies the dialog's accessible name. */
  readonly title: ReactNode;
  /** Optional supporting copy associated with the dialog. */
  readonly description?: ReactNode;
  /** Application-owned drawer body. */
  readonly children: ReactNode;
  /** Optional application-owned region below the scrolling body. */
  readonly footer?: ReactNode;
  /** `bottom` is a sheet across the foot of the viewport, for a record's details and actions on a phone. */
  readonly placement?: DrawerPlacement;
  /** `full` covers the whole viewport below the tablet breakpoint, for tasks with long lists such as filters. */
  readonly size?: DrawerSize;
  readonly closeLabel?: string;
  readonly defaultOpen?: boolean;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
}

type DrawerTrigger =
  | {
      /** The application-owned control that opens the drawer. */
      readonly trigger: ReactElement;
    }
  | {
      /**
       * No trigger: another control, such as a list row's link, opens the drawer through the controlled `open`
       * state. Focus returns to the element that had it before opening.
       */
      readonly trigger?: never;
      readonly open: boolean;
      readonly onOpenChange: (open: boolean) => void;
    };

export type DrawerProps = DrawerContentProps & DrawerTrigger;

const FLICK_WINDOW_MS = 100;
const FLICK_PX_PER_MS = 0.11;

/** Drags a bottom sheet down by its header; a flick or a quarter of its height closes it. */
function useDragToClose(close: () => void) {
  const drag = useRef<{ pointer: number; start: number; moves: { y: number; time: number }[] } | null>(null);
  const recent = (moves: { y: number; time: number }[], now: number) =>
    moves.filter((move) => now - move.time <= FLICK_WINDOW_MS);
  const held = (event: PointerEvent<HTMLElement>) =>
    !!drag.current && event.currentTarget.hasPointerCapture(drag.current.pointer);
  const end = (event: PointerEvent<HTMLElement>) => {
    const current = drag.current;
    const element = event.currentTarget.closest<HTMLElement>('[role="dialog"]');
    if (current?.pointer !== event.pointerId || !held(event) || !element) return;
    drag.current = null;
    const moves = recent(current.moves, event.timeStamp);
    const [first, last] = [moves[0], moves[moves.length - 1]];
    const velocity = first && last ? (last.y - first.y) / Math.max(1, last.time - first.time) : 0;
    element.style.transition = "";
    if (event.type === "pointerup" && (velocity > FLICK_PX_PER_MS || event.clientY - current.start > element.offsetHeight / 4)) close();
    else element.style.transform = "";
  };

  return {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      if (held(event) || event.button !== 0 || (event.target as Element).closest("button, a")) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { pointer: event.pointerId, start: event.clientY, moves: [] };
    },
    onPointerMove(event: PointerEvent<HTMLElement>) {
      const current = drag.current;
      const element = event.currentTarget.closest<HTMLElement>('[role="dialog"]');
      if (current?.pointer !== event.pointerId || !held(event) || !element) return;
      current.moves = [...recent(current.moves, event.timeStamp), { y: event.clientY, time: event.timeStamp }];
      element.style.transition = "none";
      element.style.transform = `translateY(${Math.max(0, event.clientY - current.start)}px)`;
    },
    onPointerUp: end,
    onPointerCancel: end,
  };
}

/**
 * A modal side sheet for supporting tasks and compact navigation.
 *
 * Focus containment, background interaction blocking, Escape dismissal, outside
 * press dismissal, and focus restoration are delegated to Base UI's Dialog.
 */
export function Drawer({
  trigger,
  title,
  description,
  children,
  footer,
  placement = "end",
  size = "default",
  closeLabel = "Close",
  defaultOpen,
  open,
  onOpenChange,
}: DrawerProps) {
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null);
  const actions = useRef<Dialog.Root.Actions>(null);
  const dragToClose = useDragToClose(() => actions.current?.close());
  const slots = drawer({ placement, size });
  const capture = (node: HTMLElement | null) => {
    if (node && node.ownerDocument.body !== portalContainer) {
      setPortalContainer(node.ownerDocument.body);
    }
  };

  return (
    <Dialog.Root
      defaultOpen={defaultOpen}
      modal
      open={open}
      onOpenChange={(nextOpen) => onOpenChange?.(nextOpen)}
      actionsRef={actions}
    >
      {/* The trigger, or without one a hidden marker, names the document to portal into, such as a catalogue iframe. */}
      {trigger ? <Dialog.Trigger render={trigger} ref={capture} /> : <span hidden ref={capture} />}
      <Dialog.Portal container={portalContainer}>
        <Dialog.Backdrop className={slots.backdrop()} />
        <Dialog.Viewport
          className={slots.viewport()}
          data-placement={placement}
        >
          <Dialog.Popup
            className={cn(surface({ tone: "overlay", elevation: "showcase" }), slots.popup())}
            data-placement={placement}
            data-size={size}
          >
            <header className={slots.header()} {...(placement === "bottom" ? dragToClose : {})}>
              <div className={slots.heading()}>
                <Dialog.Title className={slots.title()}>
                  {title}
                </Dialog.Title>
                {description ? (
                  <Dialog.Description className={slots.description()}>
                    {description}
                  </Dialog.Description>
                ) : null}
              </div>
              <Dialog.Close
                className={buttonClassName({
                  variant: "ghost",
                  className: slots.close(),
                })}
                aria-label={closeLabel}
              >
                <XMarkIcon className={iconClassName("prominent")} aria-hidden="true" />
              </Dialog.Close>
            </header>
            <div className={slots.body()}>{children}</div>
            {footer ? <footer className={slots.footer()}>{footer}</footer> : null}
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
