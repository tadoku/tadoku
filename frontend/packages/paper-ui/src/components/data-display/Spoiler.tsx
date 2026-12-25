import { useId, useRef, useState } from "react";
import { focusRing } from "../../foundations/recipes";
import { cn } from "../../foundations/variants";

export interface SpoilerProps {
  /** The text to keep blurred, and hidden from assistive technology, until the reader reveals it. */
  readonly children: string;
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
  const rest = useRef<number>();

  return (
    <button
      type="button"
      className={cn(
        "paper-spoiler relative m-0 cursor-pointer border-0 bg-transparent p-0 text-start text-inherit",
        focusRing(),
        className,
      )}
      aria-label={`${revealed ? "Hide" : "Reveal"} ${label}`}
      aria-expanded={visible}
      aria-describedby={visible ? id : undefined}
      onPointerMove={(event) => {
        if (event.pointerType !== "mouse") return;
        window.clearTimeout(rest.current);
        // oxlint-disable-next-line paper/no-effect -- Wait until the mouse stops, so passing over reveals nothing; leaving cancels it.
        rest.current = window.setTimeout(() => setHovered(true), 400);
      }}
      onPointerLeave={() => {
        window.clearTimeout(rest.current);
        setHovered(false);
      }}
      onClick={() => setRevealed(!revealed)}
    >
      <span id={id} aria-hidden={!visible} className={cn("pointer-events-none transition-swap duration-standard ease-out", !visible && "select-none blur-spoiler")}>
        {children}
      </span>
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-0 flex select-none items-center justify-center text-fine font-bold",
          "transition-swap duration-standard ease-out",
          visible && "opacity-0",
        )}
      >
        {badge}
      </span>
    </button>
  );
}
