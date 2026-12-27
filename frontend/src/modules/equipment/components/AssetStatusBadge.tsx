import { StatusBadge } from "@/components/ui/StatusBadge";

export type EquipmentStatus =
  "AVAILABLE" | "DEPLOYED" | "MAINTENANCE" | "OUT_OF_USE" | "RETIRED";

// Not exported: nothing outside this file needs the full list.
const EQUIPMENT_STATUSES: EquipmentStatus[] = [
  "AVAILABLE",
  "DEPLOYED",
  "MAINTENANCE",
  "OUT_OF_USE",
  "RETIRED",
];

/**
 * Consequences, not choices: DEPLOYED comes from checkout, OUT_OF_USE from a
 * failed inspection, RETIRED from an action that asks first. No picker may
 * offer them.
 */
export const CONSEQUENCE_STATUSES: EquipmentStatus[] = [
  "DEPLOYED",
  "OUT_OF_USE",
  "RETIRED",
];

/** The statuses a picker may set. */
export const SELECTABLE_STATUSES: EquipmentStatus[] = EQUIPMENT_STATUSES.filter(
  (status) => !CONSEQUENCE_STATUSES.includes(status),
);

export const STATUS_VARIANT: Record<
  EquipmentStatus,
  "success" | "info" | "warning" | "danger" | "secondary"
> = {
  AVAILABLE: "success",
  DEPLOYED: "info",
  MAINTENANCE: "warning",
  OUT_OF_USE: "danger",
  RETIRED: "secondary",
};

interface AssetStatusBadgeProps {
  /** Null and unknown values read as an absence. */
  status: EquipmentStatus | string | null;
  /** No stock left. It outranks the status: there is no unit to be in one. */
  gone?: boolean;
  className?: string;
}

/**
 * An unknown value, including the backend's "UNKNOWN", reads as an absence:
 * StatusBadge would otherwise print the raw string as if it were a state.
 */
export function AssetStatusBadge({
  status,
  gone = false,
  className,
}: AssetStatusBadgeProps) {
  if (gone) {
    return <StatusBadge status="GONE" ns="equipment" className={className} />;
  }
  const known = EQUIPMENT_STATUSES.includes(status as EquipmentStatus);
  return (
    <StatusBadge
      status={status}
      ns="equipment"
      variants={STATUS_VARIANT}
      labelKey={known ? undefined : "status.unknown"}
      className={className}
    />
  );
}
