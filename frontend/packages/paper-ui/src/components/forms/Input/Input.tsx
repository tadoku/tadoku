import { enterTrimmedNumber, useField } from "../field"
import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from "react"
import { cn } from "../../../foundations/variants"
import { control, field as fieldStyles, inputAction } from "../styles"
import { InputSuggestions } from "./InputSuggestions"

export interface InputAction {
  /** The button's accessible name, also shown as its tooltip. */
  readonly label: string;
  readonly icon: ReactNode;
  readonly onClick: () => void;
  readonly disabled?: boolean;
}

export interface InputProps
  extends Omit<
    InputHTMLAttributes<HTMLInputElement>,
    "name" | "onBlur" | "onChange"
  > {
  readonly label: string;
  readonly hint?: string;
  /** An icon button inside the field's end, such as one that fills the value. */
  readonly action?: InputAction;
  /** A decorative icon inside the field's start, such as a magnifier on a search field. */
  readonly icon?: ReactNode;
  /** Hides the label visually while it still names the field. Only when the placeholder or context says the same. */
  readonly labelVisibility?: "visible" | "screen-reader";
  /** Values to pick from a list that opens on a click or while typing. Any other text stays valid. */
  readonly suggestions?: readonly string[];
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    label,
    hint,
    id: providedId,
    required,
    readOnly,
    disabled,
    className,
    action,
    icon,
    labelVisibility = "visible",
    suggestions,
    ...props
  },
  forwardedRef,
) {
  const { field, error } = useField<string | number>();
  const generatedId = useId();
  const id = providedId ?? `paper-input-${generatedId.replace(/:/gu, "")}`;

  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId, props["aria-describedby"]].filter(Boolean).join(" ") || undefined;

  const slots = fieldStyles({ invalid: Boolean(error), disabled: Boolean(disabled), labelVisibility });
  const end = inputAction();
  const nativeInput = (
    <input
      {...props}
      name={field.name}
      value={typeof field.state.value === "number" && Number.isNaN(field.state.value) ? "" : field.state.value ?? ""}
      onChange={event => field.handleChange(props.type === "number" ? event.currentTarget.valueAsNumber : event.currentTarget.value)}
      onBlur={field.handleBlur}
      onPaste={event => {
        props.onPaste?.(event);
        if (props.type === "number") enterTrimmedNumber(event, field.handleChange);
      }}
      id={id}
      required={required}
      readOnly={readOnly}
      disabled={disabled}
      aria-invalid={error ? true : undefined}
      aria-describedby={describedBy}
      className={cn(
        control({ interactive: !readOnly && !error, readOnly: Boolean(readOnly), invalid: Boolean(error) }),
        action ? end.input() : undefined,
        icon ? end.iconInput() : undefined,
      )}
      ref={forwardedRef}
    />
  );
  const input = suggestions ? (
    <InputSuggestions suggestions={suggestions} value={String(field.state.value ?? "")} onChange={field.handleChange} disabled={disabled || readOnly}>
      {nativeInput}
    </InputSuggestions>
  ) : nativeInput;
  return (
    <div className={slots.root({ className })}>
      <label className={slots.label()} htmlFor={id}>
        {label}
        {required ? (
          <span className={slots.required()} aria-hidden="true">
            *
          </span>
        ) : null}
      </label>
      {/* The group exists only with an icon or action, so a plain Input keeps its DOM. */}
      {action || icon ? (
        <div className={end.group()}>
          {icon ? <span className={end.icon()} aria-hidden="true">{icon}</span> : null}
          {input}
          {action ? (
            <button
              type="button"
              className={end.action()}
              aria-label={action.label}
              title={action.label}
              disabled={disabled || action.disabled}
              onClick={action.onClick}
            >
              {action.icon}
            </button>
          ) : null}
        </div>
      ) : input}
      {hint ? (
        <p className={slots.hint()} id={hintId}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p className={slots.error()} id={errorId} role="alert">
          {error || "Check this field."}
        </p>
      ) : null}
    </div>
  );
});
