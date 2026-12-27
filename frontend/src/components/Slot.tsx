import React, { useMemo } from "react";
import { moduleRegistry } from "../lib/moduleRegistry";
import { useModules } from "../contexts/ModulesContext";
import { holdsPermission } from "../hooks/useHasPermission";
import { useAuthStore } from "../store/authStore";
import type { SlotContribution, SlotDataMap } from "../lib/moduleRegistry";
import ErrorBoundary from "./ErrorBoundary";

interface SlotProps {
  name: string;
  data?: unknown;
  className?: string;
  fallback?: React.ReactNode;
}

type SlotComponent = (props: { data: unknown }) => React.ReactNode;

/**
 * Renders a slot's contributions from modules by priority, with a fallback.
 * Prefer `TypedSlot<K>` for type safety.
 */
export const Slot: React.FC<SlotProps> = ({
  name,
  data,
  className,
  fallback,
}) => {
  const { enabledModules } = useModules();

  const components = useMemo(() => {
    return moduleRegistry.getSlotComponents(
      name,
      enabledModules,
    ) as SlotComponent[];
  }, [name, enabledModules]);

  if (components.length === 0) {
    return <>{fallback || null}</>;
  }

  return (
    <div className={`slot-container slot-${name} ${className || ""}`}>
      {components.map((component, index) => (
        <SlotContent
          key={`${name}-${index}`}
          component={component}
          data={data}
        />
      ))}
    </div>
  );
};

/**
 * One module's slot component: its failure stays inside, and a lazy one does not
 * hold up the page.
 */
export function SlotContent({
  component: Component,
  data,
  fallback = null,
}: {
  component: SlotComponent | SlotContribution["component"];
  data: unknown;
  /** Shown while a lazy component loads. */
  fallback?: React.ReactNode;
}) {
  return (
    <ErrorBoundary variant="mini">
      <React.Suspense fallback={fallback}>
        <Component data={data} />
      </React.Suspense>
    </ErrorBoundary>
  );
}

/**
 * Enabled modules' slot contributions by priority, for a page that lays them out
 * itself (e.g. as tabs). One whose tab needs a read the role lacks is left out.
 * Render with `SlotContent`.
 */
export function useSlotContributions(
  name: keyof SlotDataMap,
): SlotContribution[] {
  const { enabledModules } = useModules();
  const user = useAuthStore((s) => s.user);
  return useMemo(
    () =>
      moduleRegistry
        .getSlotContributions(name, enabledModules)
        .filter(
          ({ tab }) =>
            !tab?.permission || holdsPermission(user, tab.permission),
        ),
    [name, enabledModules, user],
  );
}

// ---------------------------------------------------------------------------
// TypedSlot — type-safe variant using SlotDataMap contracts
// ---------------------------------------------------------------------------

interface TypedSlotProps<K extends keyof SlotDataMap> {
  name: K;
  data: SlotDataMap[K];
  className?: string;
  fallback?: React.ReactNode;
}

/**
 * `Slot` with `data` checked against `SlotDataMap[name]`.
 *
 * @example
 * <TypedSlot name="item_edit_extra" data={{ item, formData, handleInputChange }} />
 */
export function TypedSlot<K extends keyof SlotDataMap>({
  name,
  data,
  className,
  fallback,
}: TypedSlotProps<K>) {
  return (
    <Slot
      name={name as string}
      data={data}
      className={className}
      fallback={fallback}
    />
  );
}
