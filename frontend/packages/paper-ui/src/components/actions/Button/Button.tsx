import {
  forwardRef,
  useId,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import { pressable } from "../../../foundations/recipes";
import { tv } from "../../../foundations/variants";

export const BUTTON_VARIANTS = [
  "default",
  "outline",
  "ghost",
  "link",
  "destructive",
  "destructive-ghost",
] as const;

export type ButtonVariant = (typeof BUTTON_VARIANTS)[number];

export interface ButtonRecipeOptions {
  readonly variant?: ButtonVariant;
  readonly fullWidth?: boolean;
  readonly loading?: boolean;
  readonly className?: string;
}

const contentTransition = "transition-swap duration-quick ease-out";
const hiddenContent = "opacity-0 blur-swap delay-loading starting:opacity-full starting:blur-none";

export const button = tv({
  slots: {
    base: [
      "paper-button relative inline-flex min-h-control select-none items-center justify-center gap-2",
      "px-button-x pt-button-top pb-button-bottom text-button font-semibold leading-none text-center no-underline",
      "rounded-none border border-b-edge border-button-shade bg-action text-on-action",
      "cursor-pointer",
      pressable({ scale: true }),
      "not-disabled:not-aria-disabled:hover:bg-action-hover not-disabled:not-aria-disabled:active:bg-action-active",
      "disabled:cursor-default disabled:bg-disabled disabled:text-muted aria-disabled:cursor-default aria-disabled:bg-disabled aria-disabled:text-muted",
    ],
    icon: ["paper-button__icon inline-grid size-icon flex-none place-items-center *:size-full", contentTransition],
    spinner: [
      "paper-button__spinner absolute inset-0 m-auto size-icon",
      "rounded-full border-edge border-current border-e-transparent",
      "opacity-0 pointer-events-none transition-opacity duration-quick ease-out",
    ],
    label: ["paper-button__label", contentTransition],
    status: "paper-visually-hidden sr-only",
  },
  variants: {
    variant: {
      default: { base: "paper-button--default" },
      outline: {
        base: [
          "paper-button--outline border-button-edge bg-raised text-ink disabled:bg-transparent aria-disabled:bg-transparent",
          "not-disabled:not-aria-disabled:hover:border-button-edge-hover not-disabled:not-aria-disabled:hover:bg-neutral-hover",
          "not-disabled:not-aria-disabled:active:border-button-edge-hover not-disabled:not-aria-disabled:active:bg-neutral-hover",
          "data-popup-open:border-button-edge-hover data-popup-open:bg-neutral-hover",
        ],
      },
      ghost: {
        base: [
          "paper-button--ghost border-transparent bg-transparent text-ink disabled:bg-transparent aria-disabled:bg-transparent",
          "not-disabled:not-aria-disabled:hover:border-transparent not-disabled:not-aria-disabled:hover:bg-neutral-hover not-disabled:not-aria-disabled:hover:text-ink",
          "not-disabled:not-aria-disabled:active:border-transparent not-disabled:not-aria-disabled:active:bg-neutral-hover not-disabled:not-aria-disabled:active:text-ink",
          "data-popup-open:border-transparent data-popup-open:bg-neutral-hover data-popup-open:text-ink",
        ],
      },
      link: {
        base: [
          "paper-button--link min-h-auto p-0 border-0 bg-transparent text-link underline underline-offset-link",
          "disabled:bg-transparent aria-disabled:bg-transparent",
          "not-disabled:not-aria-disabled:hover:bg-transparent not-disabled:not-aria-disabled:active:bg-transparent",
          "motion-safe:not-disabled:not-aria-disabled:active:scale-none",
        ],
      },
      destructive: {
        base: [
          "paper-button--destructive bg-destructive text-on-destructive",
          "not-disabled:not-aria-disabled:hover:bg-destructive-hover not-disabled:not-aria-disabled:active:bg-destructive-hover",
        ],
      },
      "destructive-ghost": {
        base: [
          "paper-button--destructive-ghost border-transparent bg-transparent text-danger",
          "not-disabled:not-aria-disabled:hover:border-transparent not-disabled:not-aria-disabled:hover:bg-destructive-soft",
          "not-disabled:not-aria-disabled:active:border-transparent not-disabled:not-aria-disabled:active:bg-destructive-soft",
        ],
      },
    },
    fullWidth: { true: { base: "paper-button--full-width w-full" } },
    /** The spinner covers the content, which keeps its space so the button does not change size. */
    loading: {
      false: { spinner: "animate-spin-idle" },
      true: {
        base: "paper-button--loading",
        icon: hiddenContent,
        label: hiddenContent,
        spinner: "opacity-full delay-loading starting:opacity-0 animate-spin",
      },
    },
  },
  defaultVariants: { variant: "default" },
});

export function buttonClassName({
  variant = "default",
  fullWidth = false,
  loading = false,
  className,
}: ButtonRecipeOptions = {}): string {
  return button({ variant, fullWidth, loading }).base({ className });
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant;
  readonly fullWidth?: boolean;
  readonly loading?: boolean;
  /** Visually hidden status announced without replacing the accessible name. */
  readonly loadingLabel?: string;
  readonly leadingIcon?: ReactNode;
  readonly trailingIcon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = "default",
    fullWidth = false,
    loading = false,
    loadingLabel = "Working",
    leadingIcon,
    trailingIcon,
    className,
    children,
    disabled,
    type = "button",
    "aria-describedby": describedBy,
    "aria-label": ariaLabel,
    ...props
  },
  ref,
) {
  const generatedId = useId();
  const loadingStatusId = `paper-button-status-${generatedId.replace(/:/gu, "")}`;
  const slots = button({ loading });
  return (
    <button
      {...props}
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      aria-label={
        ariaLabel ?? (loading && typeof children === "string" ? children : undefined)
      }
      aria-describedby={
        [describedBy, loading ? loadingStatusId : undefined].filter(Boolean).join(" ") ||
        undefined
      }
      className={buttonClassName({ variant, fullWidth, loading, className })}
    >
      <span className={slots.spinner()} aria-hidden="true" />
      {leadingIcon ? (
        <span className={slots.icon()} aria-hidden="true">
          {leadingIcon}
        </span>
      ) : null}
      <span className={slots.label()}>{children}</span>
      {trailingIcon ? (
        <span className={slots.icon()} aria-hidden="true">
          {trailingIcon}
        </span>
      ) : null}
      {loading ? (
        <span className={slots.status()} id={loadingStatusId} role="status">
          {loadingLabel}
        </span>
      ) : null}
    </button>
  );
});
