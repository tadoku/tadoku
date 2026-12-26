import { useEffect, useState, type RefObject } from "react";

/** The mask for each pair of hidden edges, start then end; a right-to-left element hides its start on the right. */
const fades = {
  "false-false": "",
  "true-false": "[mask-image:var(--effect-edge-fade-left)] rtl:[mask-image:var(--effect-edge-fade-right)]",
  "false-true": "[mask-image:var(--effect-edge-fade-right)] rtl:[mask-image:var(--effect-edge-fade-left)]",
  "true-true": "[mask-image:var(--effect-edge-fade-both)]",
} as const;

/**
 * Which edges of a sideways-scrolling element hide content, and the class that fades them. Pass a `contentKey` that
 * changes with the element's children, so added and removed ones count too.
 */
export function useEdgeFade(ref: RefObject<HTMLElement>, contentKey?: string) {
  const [hidden, setHidden] = useState({ start: false, end: false });

  // oxlint-disable-next-line paper/no-effect -- Fade only the edges that hide content, as the element scrolls or resizes; cleanup removes the listener and observer.
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const scrolled = Math.abs(element.scrollLeft);
      const start = scrolled > 1;
      const end = element.scrollWidth - element.clientWidth - scrolled > 1;
      setHidden((current) => current.start === start && current.end === end ? current : { start, end });
    };
    measure();
    element.addEventListener("scroll", measure, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    observer?.observe(element);
    for (const child of element.children) observer?.observe(child);
    return () => {
      element.removeEventListener("scroll", measure);
      observer?.disconnect();
    };
  }, [ref, contentKey]);

  return { ...hidden, className: fades[`${hidden.start}-${hidden.end}`] };
}
