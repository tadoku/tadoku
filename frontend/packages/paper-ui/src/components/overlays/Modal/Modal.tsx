import { Dialog } from "@base-ui/react/dialog";
import {
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { XMarkIcon, iconClassName } from "../../../icons";
import { buttonClassName, type ButtonVariant } from "../../actions/Button";
import { rememberFocus } from "../../../foundations/focus";
import { motion, pressable, surface } from "../../../foundations/recipes";
import { cn, tv } from "../../../foundations/variants";

const modal = tv({
  slots: {
    backdrop: [
      "paper-modal__backdrop fixed inset-0 z-backdrop bg-scrim opacity-full backdrop-blur-scrim",
      motion(),
      "forced-colors:bg-forced-scrim forced-colors:backdrop-blur-none",
      "forced-colors:forced-color-adjust-none",
    ],
    viewport: "paper-modal__viewport fixed inset-0 z-dialog grid place-items-center overflow-y-auto overscroll-contain p-4",
    popup: [
      "paper-modal max-h-modal w-modal overflow-y-auto overscroll-contain",
      motion({ enter: "rise" }),
    ],
    header: "paper-modal__header flex items-start justify-between gap-4 border-b border-rule-subtle p-5",
    title: "paper-modal__title m-0 font-display text-section leading-section",
    description: "paper-modal__description mb-0 mt-1.5 wrap-anywhere text-muted",
    close: [
      pressable({ scale: true }),
      "paper-modal__icon-close grid size-control flex-none cursor-pointer place-items-center",
      "border border-transparent bg-transparent p-0 text-2xl text-muted",
      "not-disabled:hover:border-rule not-disabled:hover:bg-raised not-disabled:hover:text-ink",
      "not-disabled:active:border-rule not-disabled:active:bg-raised not-disabled:active:text-ink",
    ],
    content: "paper-modal__content p-5",
    failure: "paper-modal__failure",
    footer: "paper-modal__footer flex justify-end gap-inline border-t border-rule-subtle px-5 py-4",
  },
});

const slots = modal();
const popupClassName = cn(surface({ tone: "overlay", elevation: "showcase" }), slots.popup());

type ModalInteractionType = "mouse" | "touch" | "pen" | "keyboard" | "";
type ModalInitialFocus =
  | boolean
  | RefObject<HTMLElement | null>
  | ((openType: ModalInteractionType) => boolean | HTMLElement | null | void);

function firstField(popup: HTMLElement | null) {
  const fields = popup?.querySelectorAll<HTMLElement>('input:not([type="hidden"]), select, textarea, .paper-toggle-select__option');
  return Array.from(fields ?? []).find(field =>
    field.tabIndex >= 0 && !field.matches(":disabled") && !field.closest("[inert]") &&
    // Radios match :indeterminate when their group has no selection.
    !field.matches('input[type="radio"]:not(:checked, :indeterminate)') &&
    field.checkVisibility?.({ visibilityProperty: true }) !== false
  );
}

/** The dialog's footer: a confirmation Paper runs, application-owned content, or none. */
export type ModalFooter =
  | {
      readonly kind: "confirm";
      readonly label: string;
      readonly pendingLabel: string;
      readonly variant?: ButtonVariant;
      readonly cancelLabel?: string;
      /**
       * Resolves to `null` when the action succeeded, which closes the dialog, or to the failure message to show.
       * Until it settles, both buttons are disabled and the dialog cannot be dismissed.
       */
      readonly onConfirm: () => Promise<string | null>;
    }
  | { readonly kind: "custom"; readonly content: ReactNode }
  /** No footer; the header close button and Escape key remain available dismissal paths. */
  | { readonly kind: "none" };

interface ModalContentProps {
  readonly title: string;
  readonly description?: string;
  readonly children: ReactNode;
  readonly closeLabel?: string;
  readonly footer: ModalFooter;
  readonly defaultOpen?: boolean;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  /**
   * Determines which application-owned element receives focus when opened. Defaults to the first field, then a
   * confirm footer's Cancel. A touch open focuses no field, so the on-screen keyboard stays closed.
   */
  readonly initialFocus?: ModalInitialFocus;
}

type ModalTrigger =
  | {
      /**
       * Application-owned trigger element. Paper adds the dialog behavior and ARIA
       * state without replacing the element's appearance or ref.
       */
      readonly trigger: ReactElement;
    }
  | {
      /**
       * No trigger: another control, such as an `ActionMenu` item, opens the
       * dialog through the controlled `open` state.
       */
      readonly trigger?: never;
      readonly open: boolean;
      readonly onOpenChange: (open: boolean) => void;
    };

export type ModalProps = ModalContentProps & ModalTrigger;

export function Modal({
  trigger,
  title,
  description,
  children,
  closeLabel = "Close",
  footer,
  defaultOpen = false,
  open,
  onOpenChange,
  initialFocus,
}: ModalProps) {
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null);
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const pendingRef = useRef(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);

  const captureTrigger = (node: HTMLElement | null) => {
    if (node && node.ownerDocument.body !== portalContainer) {
      setPortalContainer(node.ownerDocument.body);
    }
  };

  const changeOpen = (next: boolean) => {
    setFailure(null);
    setUncontrolledOpen(next);
    onOpenChange?.(next);
  };

  const confirm = async (onConfirm: () => Promise<string | null>) => {
    if (pendingRef.current) return;
    const restoreFocus = rememberFocus(cancelRef.current?.ownerDocument ?? document);
    pendingRef.current = true;
    setPending(true);
    setFailure(null);
    const release = () => {
      pendingRef.current = false;
      setPending(false);
    };

    try {
      const result = await onConfirm();
      if (result === null) {
        release();
        changeOpen(false);
        return;
      }
      // The buttons must be enabled again before one can take focus.
      flushSync(() => {
        release();
        setFailure(result);
      });
    } catch (error) {
      flushSync(release);
      reportError(error);
    }
    restoreFocus();
  };

  return (
    <Dialog.Root
      open={open ?? uncontrolledOpen}
      onOpenChange={(next, details) => {
        if (pendingRef.current) details.cancel();
        else changeOpen(next);
      }}
    >
      {trigger ? <Dialog.Trigger ref={captureTrigger} render={trigger} /> : null}
      {/* A trigger names the document to portal into, such as a catalogue iframe; without one, the current document. */}
      <Dialog.Portal container={trigger ? portalContainer : undefined}>
        <Dialog.Backdrop className={slots.backdrop()} />
        <Dialog.Viewport className={slots.viewport()}>
          <Dialog.Popup
            ref={popupRef}
            className={popupClassName}
            initialFocus={initialFocus ?? ((openType) => {
              if (openType === "touch") return footer.kind === "confirm" ? cancelRef.current : popupRef.current;
              return firstField(popupRef.current)
                ?? (footer.kind === "confirm" ? cancelRef.current : true);
            })}
          >
            <header className={slots.header()}>
              <div>
                <Dialog.Title className={slots.title()}>{title}</Dialog.Title>
                {description ? (
                  <Dialog.Description className={slots.description()}>
                    {description}
                  </Dialog.Description>
                ) : null}
              </div>
              <Dialog.Close
                className={slots.close()}
                aria-label={closeLabel}
                disabled={pending}
              >
                <XMarkIcon className={iconClassName("prominent")} aria-hidden="true" />
              </Dialog.Close>
            </header>
            <div className={slots.content()}>
              {footer.kind === "confirm" && !description ? (
                <Dialog.Description render={<div />}>{children}</Dialog.Description>
              ) : children}
              {failure ? <p className={slots.failure()} role="alert">{failure}</p> : null}
            </div>
            {footer.kind === "confirm" ? (
              <footer className={slots.footer()}>
                <Dialog.Close
                  ref={cancelRef}
                  className={buttonClassName({ variant: "outline" })}
                  disabled={pending}
                >
                  {footer.cancelLabel ?? "Cancel"}
                </Dialog.Close>
                <button
                  type="button"
                  className={buttonClassName({ variant: footer.variant })}
                  disabled={pending}
                  onClick={() => void confirm(footer.onConfirm)}
                >
                  {pending ? footer.pendingLabel : footer.label}
                </button>
              </footer>
            ) : footer.kind === "custom" ? (
              <footer className={slots.footer()}>{footer.content}</footer>
            ) : null}
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
