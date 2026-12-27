import { useId, useState } from "react";
import { focusRing } from "../../foundations/recipes";
import { cn } from "../../foundations/variants";

export interface SpoilerProps {
  /** The text to keep blurred, and hidden from assistive technology, until the reader reveals it. */
  readonly children: string | React.ReactElement<{ children: string }, "bdi">;
  /** Names the text in the button's label, such as "NSFW description" for "Reveal NSFW description". */
  readonly label: string;
  /** A short word shown over the blurred text, such as "NSFW". */
  readonly badge: string;
  readonly className?: string;
}

/** Text stays hidden until the reader reveals it. */
export function Spoiler({ children, label, badge, className }: SpoilerProps) {
  const id = useId();
  const [revealed, setRevealed] = useState(false);

  return (
    <span className={cn("paper-spoiler relative inline-block text-start", className)}>
      <button
        id={id}
        type="button"
        className={cn("absolute inset-0 m-0 size-full cursor-pointer select-text border-0 bg-transparent p-0", focusRing())}
        aria-label={`${revealed ? "Hide" : "Reveal"} ${label}`}
        aria-expanded={revealed}
        onClick={() => setRevealed(!revealed)}
      />
      {/* Once revealed, the label lets readers drag to select and forwards a click to the button. */}
      <label
        htmlFor={id}
        aria-hidden={!revealed}
        className={cn(
          "transition-swap duration-standard ease-out motion-reduce:transition-none",
          revealed ? "relative cursor-pointer select-text" : "pointer-events-none select-none blur-spoiler",
        )}
      >
        {children}
      </label>
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-0 flex select-none items-center justify-center text-fine font-bold",
          "transition-fade duration-standard ease-out motion-reduce:transition-none",
          revealed && "invisible opacity-0",
        )}
      >
        {badge}
      </span>
    </span>
  );
}
