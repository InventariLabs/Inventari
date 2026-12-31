import { instantToZonedWall, useOrganizationTimezone } from "@/module-sdk";
import type { Moment } from "@/modules/maker/lib/runSchedule";

/**
 * An instant on the organization's clock, which is the one a step's day and
 * time are kept in; now, unless an instant is given.
 */
export function useOrgNow(instant: Date = new Date()): Moment {
  const timezone = useOrganizationTimezone();
  const wall = instantToZonedWall(instant.toISOString(), timezone);
  return { day: wall.date, time: wall.time };
}
