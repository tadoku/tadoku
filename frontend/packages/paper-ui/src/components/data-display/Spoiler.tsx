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

/** Text the reader reveals with a click, or previews while a mouse rests on it. Before hydration it stays hidden. */
export function Spoiler({ children, label, badge, className }: SpoilerProps) {
  const id = useId();
  const [revealed, setRevealed] = useState(false);
  const [hovered, setHovered] = useState(false);
  const visible = revealed || hovered;

  return (
    <span
      className={cn("paper-spoiler relative inline-block text-start", className)}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") setHovered(true);
      }}
      onPointerLeave={() => setHovered(false)}
    >
      <button
        id={id}
        type="button"
        className={cn("absolute inset-0 m-0 size-full cursor-pointer select-text border-0 bg-transparent p-0", focusRing())}
        aria-label={`${revealed ? "Hide" : "Reveal"} ${label}`}
        aria-expanded={visible}
        onClick={() => setRevealed(!revealed)}
      />
      {/* Once revealed, the label lets readers drag to select and forwards a click to the button. */}
      <label
        htmlFor={id}
        aria-hidden={!visible}
        className={cn(
          revealed ? "relative cursor-pointer" : "pointer-events-none",
          visible ? "select-text" : "select-none blur-spoiler",
        )}
      >
        {children}
      </label>
      {visible ? null : (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex items-center justify-center text-fine font-bold"
        >
          {badge}
        </span>
      )}
    </span>
  );
}
