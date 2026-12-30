import {
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { ChevronDownIcon, iconClassName } from "../../icons";
import { FieldFrame, describedBy, useField, type FieldContract, type Option, type OptionGroup } from "./field";
import { choice, choiceField, control, field as fieldStyles, selectFrame } from "./styles";

export interface TextAreaProps
  extends FieldContract,
    Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "name" | "onChange" | "onBlur" | "required"> {}

export function TextArea({
  label,
  hint,
  required,
  id: providedId,
  ...props
}: TextAreaProps) {
  const generatedId = useId();
  const id = providedId ?? `paper-textarea-${generatedId.replace(/:/gu, "")}`;
  const { field, error } = useField<string>();
  return (
    <FieldFrame id={id} label={label} hint={hint} required={required} error={error}>
      <textarea
        {...props}
        name={field.name}
        value={field.state.value ?? ""}
        onChange={event => field.handleChange(event.currentTarget.value)}
        onBlur={field.handleBlur}
        id={id}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={[props["aria-describedby"], describedBy(id, hint, error)].filter(Boolean).join(" ") || undefined}
        className={control({ kind: "textarea", interactive: !props.readOnly && !error, readOnly: Boolean(props.readOnly), invalid: Boolean(error) })}
      />
    </FieldFrame>
  );
}

export interface SelectProps
  extends FieldContract,
    Omit<SelectHTMLAttributes<HTMLSelectElement>, "name" | "onChange" | "onBlur" | "required"> {
  readonly options: readonly Option<string>[];
  readonly groups?: readonly OptionGroup<string>[];
  readonly placeholder?: string;
  /** Hides the label visually while it still names the field. Only when its options or context say the same. */
  readonly labelVisibility?: "visible" | "screen-reader";
}

export function Select({
  label,
  hint,
  required,
  options,
  groups,
  placeholder,
  labelVisibility,
  id: providedId,
  ...props
}: SelectProps) {
  const generatedId = useId();
  const id = providedId ?? `paper-select-${generatedId.replace(/:/gu, "")}`;
  const { field, error } = useField<string>();
  const frame = selectFrame();
  return (
    <FieldFrame id={id} label={label} hint={hint} required={required} error={error} labelVisibility={labelVisibility}>
      <span className={frame.root()}>
        <select
          {...props}
          name={field.name}
          value={field.state.value ?? ""}
          onChange={event => field.handleChange(event.currentTarget.value)}
          onBlur={field.handleBlur}
          id={id}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(id, hint, error, props["aria-describedby"])}
          className={control({ kind: "select", interactive: !error, invalid: Boolean(error) })}
        >
          {placeholder ? <option value="">{placeholder}</option> : null}
          {groups
            ? groups.map((group) => (
                <optgroup key={group.label} label={group.label}>
                  {group.options.map((option) => (
                    <option key={option.value} value={option.value} disabled={option.disabled}>
                      {option.label}
                    </option>
                  ))}
                </optgroup>
              ))
            : options.map((option) => (
                <option key={option.value} value={option.value} disabled={option.disabled}>
                  {option.label}
                </option>
              ))}
        </select>
        <ChevronDownIcon
          className={iconClassName("compact", frame.icon())}
          aria-hidden="true"
        />
      </span>
    </FieldFrame>
  );
}

export interface CheckboxProps
  extends FieldContract,
    Omit<InputHTMLAttributes<HTMLInputElement>, "name" | "type" | "onChange" | "onBlur" | "required"> {
  /** `card` frames the choice as a selectable row, for choices with their own details. */
  readonly variant?: "default" | "card";
  /** A card's secondary line under its label. */
  readonly description?: ReactNode;
  /** A card's trailing detail, such as a value or why it is unavailable. */
  readonly aside?: ReactNode;
}

export function Checkbox({
  label,
  hint,
  required,
  id: providedId,
  variant = "default",
  description,
  aside,
  ...props
}: CheckboxProps) {
  const generatedId = useId();
  const id = providedId ?? `paper-checkbox-${generatedId.replace(/:/gu, "")}`;
  const { field, error } = useField<boolean | string[]>();
  const selected = field.state.value;
  const option = typeof props.value === "string" ? props.value : undefined;
  const card = variant === "card";
  // A card's label element wraps its details too, so the box is named by the label text alone and described by the rest.
  const details = card
    ? [description ? `${id}-description` : undefined, aside ? `${id}-aside` : undefined].filter(Boolean).join(" ")
    : "";
  const external = [details, props["aria-describedby"]].filter(Boolean).join(" ") || undefined;
  const slots = choice({ card, invalid: Boolean(error) });
  const fieldSlots = fieldStyles({ afterChoice: true });
  return (
    <fieldset className={choiceField({ invalid: Boolean(error) }).root()}>
      <label className={slots.root()} htmlFor={id}>
        <input
          {...props}
          name={field.name}
          checked={option === undefined ? selected === true : Array.isArray(selected) && selected.includes(option)}
          onChange={event => {
            if (option === undefined) {
              field.handleChange(event.currentTarget.checked);
            } else {
              const values = Array.isArray(selected) ? selected : [];
              field.handleChange(event.currentTarget.checked
                ? [...values, option]
                : values.filter(value => value !== option));
            }
          }}
          onBlur={field.handleBlur}
          id={id}
          type="checkbox"
          required={required}
          aria-invalid={error ? true : undefined}
          aria-labelledby={card ? `${id}-label` : undefined}
          aria-describedby={describedBy(id, hint, error, external)}
          className={slots.input()}
        />
        {card ? (
          <>
            <span className={slots.body()}>
              <span className={slots.label()} id={`${id}-label`}>{label}</span>
              {description ? <span className={slots.description()} id={`${id}-description`}>{description}</span> : null}
            </span>
            {aside ? <span className={slots.aside()} id={`${id}-aside`}>{aside}</span> : null}
          </>
        ) : <span className={slots.text()}>{label}</span>}
      </label>
      {hint ? <p className={fieldSlots.hint()} id={`${id}-hint`}>{hint}</p> : null}
      {error ? <p className={fieldSlots.error()} id={`${id}-error`} role="alert">{error}</p> : null}
    </fieldset>
  );
}
