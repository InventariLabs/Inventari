/**
 * Whether the signed-in user holds this assignment, so the return is worded as
 * theirs. Matched by the row's address or the server's `held_by_viewer` (a
 * partner with the viewer's address), as "My assets" lists.
 */
import { useIsSignedInAs } from "@/module-sdk";

export function useHoldsAssignment(
  assignment: {
    assigned_to_email?: string | null;
    holder_kind?: string | null;
    held_by_viewer?: boolean | null;
  } | null,
): boolean {
  const same = useIsSignedInAs(assignment?.assigned_to_email);
  const held = same || assignment?.held_by_viewer === true;
  return held && assignment?.holder_kind !== "location";
}
