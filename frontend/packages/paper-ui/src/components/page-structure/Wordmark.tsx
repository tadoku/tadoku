import { useId, type SVGAttributes } from "react";
import { cn } from "../../foundations/variants";

/**
 * Tadoku's wordmark in the surrounding theme's colours: a violet Cut Meter and a neutral word. A height utility
 * resizes it; pass `aria-hidden` where its link already names Tadoku. `assets/brand/wordmark.svg` draws the same outlines.
 */
export function Wordmark({ className, ...props }: SVGAttributes<SVGSVGElement>) {
  const mask = useId();
  return (
    <svg
      viewBox="0 0 179.3255 40.044"
      width="179"
      height="40"
      role="img"
      aria-label="Tadoku"
      {...props}
      className={cn("block h-brand w-fit flex-none", className)}
    >
      <mask id={mask}>
        {/* oxlint-disable-next-line shadcn/no-raw-colors -- A mask reads luminance; white keeps the bars. */}
        <rect width="64" height="64" fill="white" />
        {/* oxlint-disable-next-line shadcn/no-raw-colors -- Black cuts them. */}
        <path d="M2 43L62 17" stroke="black" strokeWidth="8" />
      </mask>
      <path
        className="fill-link forced-colors:fill-forced-ink"
        mask={`url(#${mask})`}
        transform="translate(0 0.432) scale(0.603 0.603)"
        d="M7 38h13v18H7zM25 24h14v32H25zM44 8h13v48H44z"
      />
      <g className="fill-ink forced-colors:fill-forced-ink" fillRule="evenodd" transform="translate(46.1295 7.4) scale(0.268 0.268)">
        <path transform="translate(-1 0)" d="M12 0H31.5V21H55V38.55H31.5V71Q31.5 83.45 44 83.45H55V101H41Q12 101 12 73V38.55H1V21H12Z" />
        <path transform="translate(61 0)" d="M81 21V100H61.5V91C55 99 47 102 37 102C16 102 0 85 0 61C0 37 16 19 37 19Q52 19 61.5 30V21ZM41 37.5A21.5 23 0 1 0 41 83.5A21.5 23 0 1 0 41 37.5Z" />
        <path transform="translate(153 0)" d="M81 -8V100H61.5V91C55 99 47 102 37 102C16 102 0 85 0 61C0 37 16 19 37 19Q52 19 61.5 30V-8ZM41 37.5A21.5 23 0 1 0 41 83.5A21.5 23 0 1 0 41 37.5Z" />
        <path transform="translate(245 0)" d="M42 19A42 41.5 0 1 1 42 102A42 41.5 0 1 1 42 19ZM42 37.5A21.5 23 0 1 0 42 83.5A21.5 23 0 1 0 42 37.5Z" />
        <path transform="translate(340 0)" d="M0 -8H20.5V54.5L48.175 21H73L41.7 57L75 100H49.55L28 70.5L20.5 79V100H0Z" />
        <path transform="translate(423 0)" d="M0 21H20.5V65Q20.5 83.5 37 83.5T53.5 65V21H74V66C74 90 60 102 37 102S0 90 0 66Z" />
      </g>
    </svg>
  );
}
