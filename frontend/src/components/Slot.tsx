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
 * Slot component that renders content from multiple modules.
 * Supports priorities and fallback UI.
 *
 * For compile-time type safety use TypedSlot<K> instead.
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
 * One module's component in a slot. A failure stays inside it, and a lazy one
 * loads without holding up the page around it.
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
 * The enabled modules' contributions to a slot, in priority order, for a
 * page that lays them out itself — each one a tab, with the name its `tab`
 * gives it. A contribution whose tab names a read the signed-in role does not
 * hold is left out: its content would open on a refusal. Render each with
 * `SlotContent`.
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
 * Type-safe version of Slot.
 * The ``data`` prop is validated against ``SlotDataMap[name]`` at compile time.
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
