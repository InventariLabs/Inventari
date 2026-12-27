import * as React from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { DynamicIcon } from "./DynamicIcon";
import { FIELD_LABEL_CLASS, RequiredStar } from "./fieldLabel";

export interface SelectOption {
  id: string;
  name: string;
  icon?: string;
  color?: string;
}

const SelectGroup = SelectPrimitive.Group;
const SelectLabel = SelectPrimitive.Label;
const SelectSeparator = SelectPrimitive.Separator;

const SelectContent = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content>
>(({ className, children, ...props }, ref) => (
  <SelectPrimitive.Portal>
    <SelectPrimitive.Content
      ref={ref}
      className={cn(
        "relative z-[var(--z-confirm)] max-h-96 min-w-[8rem] overflow-hidden rounded-xl border border-border bg-surface-card text-on shadow-lg",
        "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2",
        className,
      )}
      {...props}
    >
      <SelectPrimitive.Viewport className="p-1">
        {children}
      </SelectPrimitive.Viewport>
    </SelectPrimitive.Content>
  </SelectPrimitive.Portal>
));
SelectContent.displayName = SelectPrimitive.Content.displayName;

const SelectItem = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item> & {
    icon?: string;
  }
>(({ className, children, icon, ...props }, ref) => (
  <SelectPrimitive.Item
    ref={ref}
    className={cn(
      "relative flex w-full cursor-pointer select-none items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium outline-none",
      // Checked row: brand tint, neutral label (UI_GUIDELINES §1.1); a
      // `dark:text-primary-300` label went dark on a dark popover.
      "focus:bg-surface-raised data-[state=checked]:bg-primary-50 data-[state=checked]:text-on data-[state=checked]:font-semibold",
      "data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
      className,
    )}
    {...props}
  >
    {icon && (
      <div className="w-7 h-7 rounded-md flex items-center justify-center shrink-0 bg-surface-inset text-on-muted">
        <DynamicIcon name={icon} size={16} strokeWidth={2.5} />
      </div>
    )}
    <span className="flex-1 truncate">
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </span>
    <SelectPrimitive.ItemIndicator>
      {/* `primary-600` carries in both themes (≥3:1, the graphics threshold);
          the `dark:` override pointed at a step that flips to a dark tint. */}
      <Check size={14} className="shrink-0 text-primary-600" />
    </SelectPrimitive.ItemIndicator>
  </SelectPrimitive.Item>
));
SelectItem.displayName = SelectPrimitive.Item.displayName;

interface SimpleSelectProps {
  options: SelectOption[];
  value: string;
  onChange: (id: string) => void;
  placeholder?: string;
  error?: string;
  className?: string;
  size?: "sm" | "default";
  /**
   * Field label in the shared wrapper, so label-to-field spacing matches Input
   * and NativeSelect.
   */
  label?: string;
  /**
   * An aria-hidden star and `aria-required` on the trigger; no native `required`,
   * as the control is a button.
   */
  required?: boolean;
  /**
   * Name for a trigger with no visible label (a filter), else it is announced as
   * just its value.
   */
  "aria-label"?: string;
  wrapperClassName?: string;
  labelClassName?: string;
  id?: string;
}

const SimpleSelect = React.forwardRef<HTMLButtonElement, SimpleSelectProps>(
  (
    {
      options,
      value,
      onChange,
      placeholder,
      error,
      className,
      size = "default",
      label,
      required,
      "aria-label": ariaLabel,
      wrapperClassName,
      labelClassName,
      id,
    },
    ref,
  ) => {
    // pattern: an English literal in a default parameter shows up in
    // every language. The caller can still pass its own placeholder.
    const { t } = useTranslation("common");
    const placeholderText = placeholder ?? t("actions.select");
    // See Input.tsx — the label needs an id to point at, and callers rarely
    // supply one.
    const generatedId = React.useId();
    const triggerId = id ?? generatedId;
    const select = (
      <SelectPrimitive.Root value={value} onValueChange={onChange}>
        <SelectPrimitive.Trigger
          ref={ref}
          id={triggerId}
          aria-label={ariaLabel}
          aria-required={required || undefined}
          className={cn(
            // One control scale with Input, NativeSelect and DateInput
            // (UI_GUIDELINES §2.10).
            "hit-y flex w-full items-center justify-between gap-3 rounded-lg border bg-surface-card text-sm",
            "focus:outline-none focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500",
            "data-[placeholder]:text-on-secondary",
            "disabled:cursor-not-allowed disabled:opacity-50",
            size === "sm"
              ? "h-control-sm md:h-8 px-3 text-xs"
              : "h-control md:h-10 px-3",
            // A selected value does not change border or background (§2.10).
            error ? "border-red-500 text-on" : "border-border text-on",
            className,
          )}
        >
          {/* A button centres its text, and a long value wrapped out of the
              control: one line, from the left. */}
          <span className="min-w-0 flex-1 truncate text-left">
            <SelectPrimitive.Value placeholder={placeholderText} />
          </span>
          {error && (
            <span className="text-xs text-red-600 font-medium">{error}</span>
          )}
          <ChevronDown
            size={18}
            className="shrink-0 text-on-muted max-md:size-4"
          />
        </SelectPrimitive.Trigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.id} value={option.id} icon={option.icon}>
              {option.name}
            </SelectItem>
          ))}
        </SelectContent>
      </SelectPrimitive.Root>
    );

    // Always boxed, so `wrapperClassName` applies with or without a label.
    return (
      <div className={cn("w-full space-y-1.5", wrapperClassName)}>
        {label && (
          <label
            htmlFor={triggerId}
            className={cn(FIELD_LABEL_CLASS, labelClassName)}
          >
            {label}
            {required && <RequiredStar />}
          </label>
        )}
        {select}
      </div>
    );
  },
);
SimpleSelect.displayName = "SimpleSelect";

const Select = SimpleSelect;

export {
  Select,
  SelectGroup,
  SelectLabel,
  SelectSeparator,
  SelectContent,
  SelectItem,
};
