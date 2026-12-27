import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  employeeSearchQuery,
  useEmployeeAutocomplete,
} from "@/modules/equipment/hooks/useEmployeeAutocomplete";
import {
  organizationMembersQuery,
  useOrganizationMembers,
} from "@/modules/settings/hooks/useOrganization";

interface UseAddressMatchesDirectoryParams {
  /** The hand-typed address, trimmed. */
  email: string;
  /** Off where no person is being named (location mode, a picked person). */
  enabled: boolean;
  /** The Partners register only exists when its module is on. */
  partnersEnabled: boolean;
}

export interface AddressCheck {
  /** The settled address belongs to nobody either register knows. */
  unmatched: boolean;
  /**
   * True when the save must stop to show the warning first. Asks the registers
   * now, not after the settle window, and raises the warning itself.
   */
  holdForWarning: () => Promise<boolean>;
}

type DirectoryAnswer = { items?: Array<{ email?: string | null }> } | undefined;

const knows = (register: DirectoryAnswer, lower: string) =>
  (register?.items ?? []).some((entry) => entry.email?.toLowerCase() === lower);

/**
 * Whether an address matches neither accounts nor Partners employees. A signal,
 * not a veto: equipment also goes to people no directory knows.
 */
export function useAddressMatchesDirectory({
  email,
  enabled,
  partnersEnabled,
}: UseAddressMatchesDirectoryParams): AddressCheck {
  const queryClient = useQueryClient();
  // The highlight waits for typing to settle (no request per keystroke, no false
  // typo mid-address); the save does not wait, see `holdForWarning`.
  const [settledEmail, setSettledEmail] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSettledEmail(email), 400);
    return () => clearTimeout(timer);
  }, [email]);

  const checking = enabled && settledEmail.includes("@");
  const { data: memberData, isError: membersFailed } = useOrganizationMembers(
    0,
    20,
    settledEmail || undefined,
    { enabled: checking },
  );
  const { data: partnerData, isError: partnersFailed } =
    useEmployeeAutocomplete({
      search: settledEmail,
      enabled: partnersEnabled && checking,
    });

  const unmatched = useMemo(() => {
    // A failed register cannot say the address is unknown, so no warning.
    if (!checking || membersFailed || partnersFailed || !memberData) {
      return false;
    }
    if (partnersEnabled && !partnerData) return false;
    const lower = settledEmail.toLowerCase();
    return !knows(memberData, lower) && !knows(partnerData, lower);
  }, [
    checking,
    membersFailed,
    partnersFailed,
    memberData,
    partnerData,
    partnersEnabled,
    settledEmail,
  ]);

  const holdForWarning = useCallback(async () => {
    if (!enabled || !email.includes("@")) return false;
    // The warning already showed for this address; saving anyway is allowed.
    if (unmatched && settledEmail === email) return false;
    let nobodys: boolean;
    try {
      const [members, partners] = await Promise.all([
        queryClient.fetchQuery(organizationMembersQuery(0, 20, email)),
        partnersEnabled
          ? queryClient.fetchQuery(employeeSearchQuery(email))
          : undefined,
      ]);
      const lower = email.toLowerCase();
      nobodys = !knows(members, lower) && !knows(partners, lower);
    } catch {
      // Same rule as the highlighting: no answer, no accusation.
      return false;
    }
    // Answers are cached under the highlight's keys, so settling shows the warning
    // next render.
    setSettledEmail(email);
    return nobodys;
  }, [enabled, email, unmatched, settledEmail, queryClient, partnersEnabled]);

  return { unmatched, holdForWarning };
}
