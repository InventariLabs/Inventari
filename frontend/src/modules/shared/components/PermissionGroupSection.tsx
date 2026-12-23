import { ChevronDown } from "lucide-react";
import { Checkbox } from "@/components/ui/Checkbox";
import { cn } from "@/lib/utils";
import {
  groupState,
  type ListedPermission,
  type PermissionGroup,
} from "@/modules/shared/lib/permissionGroups";

interface PermissionGroupSectionProps {
  group: PermissionGroup;
  label: string;
  granted: ReadonlySet<string>;
  readOnly: boolean;
  expanded: boolean;
  onToggleExpanded: () => void;
  onToggle: (key: string) => void;
  onToggleAll: (keys: string[], next: boolean) => void;
  labelOf: (permission: ListedPermission) => string;
  descriptionOf?: (permission: ListedPermission) => string | null;
  countLabel: (held: number, total: number) => string;
}

/**
 * One module's permissions, collapsed until asked for.
 *
 * The screen this replaced put every permission of every installed module on
 * one axis of a table — thirty-three columns with nine modules enabled, and one
 * more for every module installed after. Sections turn that growth from
 * horizontal scrolling into vertical, which the reader already knows how to do.
 */
export function PermissionGroupSection({
  group,
  label,
  granted,
  readOnly,
  expanded,
  onToggleExpanded,
  onToggle,
  onToggleAll,
  labelOf,
  descriptionOf,
  countLabel,
}: PermissionGroupSectionProps) {
  const state = groupState(group, granted);
  const held = group.permissions.filter((p) => granted.has(p.key)).length;

  return (
    <section className="border border-border rounded-lg overflow-hidden">
      <div className="flex items-center gap-3 bg-surface-raised px-3 py-2.5">
        <Checkbox
          checked={state === "all"}
          indeterminate={state === "some"}
          disabled={readOnly}
          onChange={() =>
            onToggleAll(
              group.permissions.map((p) => p.key),
              state !== "all",
            )
          }
          aria-label={label}
        />
        {/* eslint-disable-next-line no-restricted-syntax -- full-width disclosure row beside its checkbox, not a chrome button; Button variants would impose padding/height/rounding on the section header */}
        <button
          type="button"
          onClick={onToggleExpanded}
          aria-expanded={expanded}
          className="flex flex-1 items-center justify-between gap-2 min-w-0 text-left"
        >
          <span className="text-sm font-medium text-on truncate">{label}</span>
          <span className="flex items-center gap-2 shrink-0">
            <span className="text-xs text-on-muted tabular-nums">
              {countLabel(held, group.permissions.length)}
            </span>
            <ChevronDown
              size={16}
              aria-hidden
              className={cn(
                "text-on-muted transition-transform",
                expanded && "rotate-180",
              )}
            />
          </span>
        </button>
      </div>

      {expanded && (
        <ul className="divide-y divide-border/60">
          {group.permissions.map((permission) => {
            const description = descriptionOf?.(permission);
            return (
              <li key={permission.key} className="px-3 py-2.5">
                <label
                  className={cn(
                    "flex items-start gap-3",
                    readOnly ? "cursor-not-allowed" : "cursor-pointer",
                  )}
                >
                  <Checkbox
                    className="mt-0.5"
                    checked={granted.has(permission.key)}
                    disabled={readOnly}
                    onChange={() => onToggle(permission.key)}
                  />
                  <span className="min-w-0">
                    <span className="block text-sm text-on">
                      {labelOf(permission)}
                    </span>
                    {description && (
                      <span className="block text-xs text-on-muted mt-0.5">
                        {description}
                      </span>
                    )}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
