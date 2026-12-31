import * as React from "react";
import { cn } from "@/lib/utils";

export interface SwitchProps {
  label: React.ReactNode;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
  "data-testid"?: string;
}

/**
 * A setting that is on or off and applies at once: the words on the left, the
 * switch on the right, and the whole row toggles it (UI_GUIDELINES §5.4).
 */
export function Switch({
  label,
  checked,
  onCheckedChange,
  disabled,
  className,
  "data-testid": testId,
}: SwitchProps) {
  return (
    <label
      className={cn(
        "flex min-h-touch max-md:min-h-control cursor-pointer select-none items-center justify-between gap-3 text-sm text-on",
        disabled && "cursor-not-allowed opacity-50",
        className,
      )}
    >
      <span className="min-w-0 break-words">{label}</span>
      <input
        type="checkbox"
        role="switch"
        className="peer sr-only"
        checked={checked}
        disabled={disabled}
        data-testid={testId}
        onChange={(event) => onCheckedChange(event.target.checked)}
      />
      {/* The drawn switch: the input above carries the state and the focus. */}
      <span
        aria-hidden="true"
        className="relative h-6 w-11 shrink-0 rounded-full bg-surface-inset transition-colors after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:bg-primary-600 peer-checked:after:translate-x-5 peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background"
      />
    </label>
  );
}
