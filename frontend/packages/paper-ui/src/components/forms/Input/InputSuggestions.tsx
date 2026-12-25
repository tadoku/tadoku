import { Autocomplete } from "@base-ui/react/autocomplete";
import { useState, type ReactElement } from "react";
import { surface } from "../../../foundations/recipes";
import { cn } from "../../../foundations/variants";
import { combobox } from "../styles";

const slots = combobox();
const maxSuggestions = 5;

/** Lists the first suggestions that contain the text of `children`, an Input's native input. Without any, no list opens. */
export function InputSuggestions({ suggestions, value, onChange, disabled, children }: {
  readonly suggestions: readonly string[];
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly disabled?: boolean;
  readonly children: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const query = value.trim().toLocaleLowerCase();
  const matches = suggestions
    .filter(suggestion => suggestion !== value && suggestion.toLocaleLowerCase().includes(query))
    .slice(0, maxSuggestions);

  return (
    <Autocomplete.Root
      items={matches}
      mode="none"
      value={value}
      onValueChange={(next, details) => {
        if (details.reason === "escape-key") details.cancel();
        else onChange(next);
      }}
      open={open && matches.length > 0}
      onOpenChange={setOpen}
      openOnInputClick
      disabled={disabled}
    >
      <Autocomplete.Input render={children} />
      <Autocomplete.Portal>
        <Autocomplete.Positioner className={slots.positioner()} sideOffset={4}>
          <Autocomplete.Popup className={cn(surface({ tone: "overlay", elevation: "floating" }), slots.popup())}>
            <Autocomplete.List>
              {matches.map((suggestion, index) => (
                <Autocomplete.Item key={suggestion} value={suggestion} index={index} className={cn(slots.item(), slots.option())}>
                  {suggestion}
                </Autocomplete.Item>
              ))}
            </Autocomplete.List>
          </Autocomplete.Popup>
        </Autocomplete.Positioner>
      </Autocomplete.Portal>
    </Autocomplete.Root>
  );
}
