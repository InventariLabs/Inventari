import { cn } from "@/lib/utils";

/**
 * Words for an icon-only control, on hover and keyboard focus. Place it inside
 * the control, which needs `relative group/tooltip` (a named group, as a list row
 * is a `group` too). No `title` beside it (a second bubble, hover only); the
 * `aria-label` carries the same words (UI_GUIDELINES §11.4). Hover only on
 * devices that really hover, as a touch screen leaves the last tap "hovered", and
 * `:focus-visible`, not focus, so a sheet returning focus after a tap does not
 * open it. `pointer-events-none` (§2.13c).
 */
export function Tooltip({
  label,
  side = "top",
}: {
  /** The words shown — the control's accessible name says the same. */
  label: string;
  /** `left` for a control against a clipping surface (the phone card's swipe layer). */
  side?: "top" | "left";
}) {
  return (
    <span
      role="tooltip"
      className={cn(
        "pointer-events-none absolute z-20 whitespace-nowrap rounded-md bg-gray-900 px-2 py-1 text-[10px] font-medium text-white opacity-0 shadow-md transition-opacity [@media(hover:hover)]:group-hover/tooltip:opacity-100 group-focus-visible/tooltip:opacity-100",
        side === "top"
          ? "bottom-full right-0 mb-1.5"
          : "right-full top-1/2 mr-1.5 -translate-y-1/2",
      )}
    >
      {label}
    </span>
  );
}
