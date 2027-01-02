import { Toast, type ToastManagerUpdateOptions } from "@base-ui/react/toast";
import {
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type PropsWithChildren,
  type ReactNode,
  useMemo,
} from "react";
import { XMarkIcon, iconClassName } from "../../icons";
import { buttonClassName, type ButtonVariant } from "../actions/Button";
import { accentRail, motion, pressable, surface } from "../../foundations/recipes";
import { cn, tv } from "../../foundations/variants";

const flash = tv({
  slots: {
    root: [
      "paper-flash relative grid items-start gap-3 border border-rule bg-paper text-ink py-3.5 pe-4 ps-flash-start",
      "before:pointer-events-none before:absolute before:-inset-y-px before:-start-px before:w-1",
      "forced-colors:before:bg-forced-ink forced-colors:before:forced-color-adjust-none",
    ],
    icon: "paper-flash__icon grid size-icon place-items-center",
    content: "paper-flash__content grid min-w-0 gap-1 wrap-anywhere",
    action: "paper-flash__action self-center",
  },
  variants: {
    variant: {
      information: { root: "paper-flash--information before:bg-information" },
      success: { root: "paper-flash--success before:bg-success" },
      warning: { root: "paper-flash--warning before:bg-warning" },
      danger: { root: "paper-flash--danger before:bg-danger" },
    },
    icon: { true: { root: "grid-cols-icon-content-end" }, false: { root: "grid-cols-content-end" } },
    alone: { true: { content: "col-span-full" } },
    action: { true: { content: "self-center" } },
  },
});

const loading = tv({
  slots: {
    root: "paper-loading inline-grid place-items-center",
    spinner: [
      "paper-loading__spinner size-icon rounded-full border-edge border-rule border-t-action",
      "animate-spin",
    ],
  },
  variants: {
    size: {
      small: { root: "paper-loading--small", spinner: "size-icon-sm" },
      default: { root: "paper-loading--default" },
      large: { root: "paper-loading--large", spinner: "size-8 border-rail" },
    },
  },
});

const toast = tv({
  slots: {
    viewport: "paper-toast-viewport fixed bottom-toast-bottom end-toast-side z-toast flex w-toast flex-col gap-2 outline-none",
    root: [
      "paper-toast relative grid gap-3 p-3.5",
      motion({ enter: "slide" }),
      "rtl:data-ending-style:data-[swipe-direction=right]:translate-x-enter",
      "data-ending-style:data-[swipe-direction=down]:translate-x-0 data-ending-style:data-[swipe-direction=down]:translate-y-enter",
    ],
    icon: "paper-toast__icon grid size-icon place-items-center",
    content: "paper-toast__content grid min-w-0 gap-1 self-center wrap-anywhere",
    title: "paper-toast__title m-0 text-body leading-125 font-semibold",
    description: "m-0",
    /** The action and the close button share the last column, so an action never pushes the close onto a new row. */
    end: "paper-toast__end flex items-center gap-2 self-start",
    close: [
      "paper-toast__close size-8 cursor-pointer border-0 bg-transparent text-muted",
      "hover:bg-neutral-hover hover:text-ink active:bg-neutral-hover active:text-ink",
      pressable({ scale: true }),
    ],
  },
  variants: {
    variant: {
      information: { root: "paper-toast--information before:bg-information", icon: "text-information" },
      success: { root: "paper-toast--success before:bg-success", icon: "text-success" },
      warning: { root: "paper-toast--warning before:bg-warning", icon: "text-warning" },
      danger: { root: "paper-toast--danger before:bg-danger", icon: "text-danger" },
    },
    rail: {
      true: {
        root: [
          "ps-toast-start",
          "before:pointer-events-none before:absolute before:-inset-y-px before:-start-px before:w-1",
          "forced-colors:before:bg-forced-ink forced-colors:before:forced-color-adjust-none",
        ],
      },
    },
    icon: { true: { root: "grid-cols-icon-content-end" }, false: { root: "grid-cols-content-end" } },
  },
});

export const FLASH_VARIANTS = ["information", "success", "warning", "danger"] as const;
export type FlashVariant = (typeof FLASH_VARIANTS)[number];

export interface FlashProps extends HTMLAttributes<HTMLDivElement> {
  readonly variant?: FlashVariant;
  readonly title?: string;
  readonly icon?: ReactNode;
  readonly action?: ReactNode;
  readonly visible?: boolean;
}

export function Flash({
  variant = "information",
  title,
  icon,
  action,
  visible = true,
  children,
  className,
  ...props
}: FlashProps) {
  if (!visible) return null;
  const slots = flash({ variant, icon: Boolean(icon), alone: !icon && !action, action: Boolean(action) });
  return (
    <div
      role={variant === "danger" ? "alert" : "status"}
      {...props}
      className={slots.root({ className })}
    >
      {icon ? <span className={slots.icon()} aria-hidden="true">{icon}</span> : null}
      <div className={slots.content()}>
        {title ? <strong>{title}</strong> : null}
        <div>{children}</div>
      </div>
      {action ? <div className={slots.action()}>{action}</div> : null}
    </div>
  );
}

export interface LoadingProps extends HTMLAttributes<HTMLDivElement> {
  readonly label?: string;
  readonly size?: "small" | "default" | "large";
  /** Keeps the live status container mounted when `false` so pending announcements update it in place. */
  readonly active?: boolean;
}

export function Loading({
  label = "Loading",
  size = "default",
  active = true,
  className,
  ...props
}: LoadingProps) {
  const slots = loading({ size });
  return (
    <div {...props} className={active ? slots.root({ className }) : "paper-visually-hidden sr-only"} role="status">
      {active ? (
        <>
          <span className={slots.spinner()} aria-hidden="true" />
          <span className="paper-visually-hidden sr-only">{label}</span>
        </>
      ) : null}
    </div>
  );
}

export interface SurfaceProps extends HTMLAttributes<HTMLElement> {
  readonly as?: "div" | "article" | "section";
  readonly elevation?: "flat" | "floating" | "showcase";
  readonly accent?: boolean;
}

export function surfaceClassName({
  elevation = "flat",
  accent = false,
  className,
}: Pick<SurfaceProps, "elevation" | "accent" | "className"> = {}): string {
  return cn(
    "paper-surface-card p-4",
    `paper-elevation-${elevation}`,
    surface({ elevation }),
    accent && ["paper-accent-rail", accentRail({ bordered: true })],
    className,
  );
}

export function Surface({
  as: Element = "div",
  elevation = "flat",
  accent = false,
  className,
  ...props
}: SurfaceProps) {
  return <Element {...props} className={surfaceClassName({ elevation, accent, className })} />;
}

export interface ButtonGroupAction {
  readonly id: string;
  readonly label: ReactNode;
  readonly href?: string;
  readonly onSelect?: () => void;
  readonly variant?: ButtonVariant;
  readonly disabled?: boolean;
  readonly visible?: boolean;
}

export interface ButtonGroupProps {
  readonly actions: readonly ButtonGroupAction[];
  readonly label?: string;
  readonly align?: "start" | "end";
}

export function ButtonGroup({ actions, label = "Actions", align = "start" }: ButtonGroupProps) {
  return (
    <div
      className={cn("paper-button-group flex flex-wrap gap-inline", align === "end" ? "paper-button-group--end justify-end" : "paper-button-group--start")}
      role="group"
      aria-label={label}
    >
      {actions.filter((action) => action.visible !== false).map((action) => {
        const className = buttonClassName({ variant: action.variant });
        return action.href ? (
          <a
            key={action.id}
            href={action.href}
            className={className}
            aria-disabled={action.disabled || undefined}
            onClick={(event) => {
              if (action.disabled) event.preventDefault();
              else action.onSelect?.();
            }}
          >
            {action.label}
          </a>
        ) : (
          <button
            key={action.id}
            type="button"
            className={className}
            disabled={action.disabled}
            onClick={action.onSelect}
          >
            {action.label}
          </button>
        );
      })}
    </div>
  );
}

export interface ToastProviderProps extends PropsWithChildren {
  readonly timeout?: number;
  readonly limit?: number;
}

export interface ToastOptions {
  readonly id?: string;
  readonly title?: ReactNode;
  readonly description?: ReactNode;
  /** Omit for a neutral toast. Danger is announced with high priority unless priority is set. */
  readonly variant?: FlashVariant;
  readonly icon?: ReactNode;
  readonly timeout?: number;
  readonly priority?: "low" | "high";
  readonly onClose?: () => void;
  readonly onRemove?: () => void;
  readonly actionProps?: ButtonHTMLAttributes<HTMLButtonElement>;
}

export type ToastUpdateOptions = Omit<ToastOptions, "id">;

/** Each stage sets its own variant: loading is neutral, success is success and error is danger. */
export type ToastPromiseMessage = string | (Omit<ToastUpdateOptions, "variant"> & { readonly variant?: never });

export interface ToastPromiseOptions<Value> {
  readonly loading: ToastPromiseMessage;
  readonly success: ToastPromiseMessage | ((result: Value) => ToastPromiseMessage);
  readonly error: ToastPromiseMessage | ((error: unknown) => ToastPromiseMessage);
}

export interface ToastManager {
  readonly add: (options: ToastOptions) => string;
  readonly close: (toastId?: string) => void;
  readonly update: (toastId: string, options: ToastUpdateOptions) => void;
  readonly promise: <Value>(
    promise: Promise<Value>,
    options: ToastPromiseOptions<Value>,
  ) => Promise<Value>;
}

interface PaperToastData {
  readonly icon?: ReactNode;
}

type BaseToastUpdate = ToastManagerUpdateOptions<PaperToastData>;

/** Leaves out unset fields, because Base UI merges an update over the current toast. A variant resets priority. */
function toBaseToast({
  variant,
  icon,
  priority = variant && (variant === "danger" ? "high" : "low"),
  ...options
}: ToastUpdateOptions): BaseToastUpdate {
  return {
    ...options,
    ...(variant && { type: variant }),
    ...(priority && { priority }),
    ...(icon !== undefined && { data: { icon } }),
  };
}

function messageOptions(message: ToastPromiseMessage): ToastUpdateOptions {
  return typeof message === "string" ? { description: message } : message;
}

function promiseStage<Input>(
  variant: FlashVariant,
  message: ToastPromiseMessage | ((input: Input) => ToastPromiseMessage),
): (input: Input) => BaseToastUpdate {
  return (input) => {
    const resolved = typeof message === "function" ? message(input) : message;
    return toBaseToast({ ...messageOptions(resolved), variant });
  };
}

/** Base UI names a rejected promise toast "error"; Paper shows it as danger. */
function toastVariant(type: string | undefined): FlashVariant | undefined {
  if (type === "error") return "danger";
  return FLASH_VARIANTS.find((variant) => variant === type);
}

function PaperToastViewport() {
  const manager = Toast.useToastManager<PaperToastData>();
  return (
    <Toast.Viewport className={toast().viewport()}>
      {manager.toasts.map((toastItem) => {
        const variant = toastVariant(toastItem.type);
        const icon = toastItem.data?.icon;
        const slots = toast({ variant, rail: Boolean(variant), icon: Boolean(icon) });

        return (
          <Toast.Root
            key={toastItem.id}
            toast={toastItem}
            style={({ transitionStatus, swipeDirection }) =>
              transitionStatus === "ending" && swipeDirection
                ? { transform: "translateX(var(--toast-swipe-movement-x)) translateY(var(--toast-swipe-movement-y))" }
                : {}
            }
            className={cn(surface({ tone: "overlay", elevation: "floating" }), slots.root())}
          >
            {icon ? <span className={slots.icon()} aria-hidden="true">{icon}</span> : null}
            <Toast.Content className={slots.content()}>
              {toastItem.title ? <Toast.Title className={slots.title()}>{toastItem.title}</Toast.Title> : null}
              {toastItem.description ? (
                <Toast.Description className={slots.description()}>{toastItem.description}</Toast.Description>
              ) : null}
            </Toast.Content>
            <div className={slots.end()}>
              {/* Base UI applies the toast's actionProps itself; spreading them again would run each handler twice. */}
              {toastItem.actionProps ? <Toast.Action className={buttonClassName({ variant: "outline" })} /> : null}
              <button
                type="button"
                className={slots.close()}
                aria-label="Dismiss notification"
                onClick={() => manager.close(toastItem.id)}
              >
                <XMarkIcon className={iconClassName("prominent")} aria-hidden="true" />
              </button>
            </div>
          </Toast.Root>
        );
      })}
    </Toast.Viewport>
  );
}

export function ToastProvider({ children, timeout, limit }: ToastProviderProps) {
  return (
    <Toast.Provider timeout={timeout} limit={limit}>
      {children}
      <PaperToastViewport />
    </Toast.Provider>
  );
}

/** Migration alias for the legacy root export. Prefer ToastProvider. */
export const ToastContainer = ToastProvider;

export function useToast(): ToastManager {
  const { add, close, update, promise } = Toast.useToastManager<PaperToastData>();
  return useMemo(
    () => ({
      add: ({ id, ...options }) => add({ id, ...toBaseToast(options) }),
      close,
      update: (toastId, options) => update(toastId, toBaseToast(options)),
      promise: (value, options) =>
        promise(value, {
          loading: toBaseToast(messageOptions(options.loading)),
          success: promiseStage("success", options.success),
          error: promiseStage("danger", options.error),
        }),
    }),
    [add, close, update, promise],
  );
}
