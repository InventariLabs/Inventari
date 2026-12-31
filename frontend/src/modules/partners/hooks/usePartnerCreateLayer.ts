import { useCallback, useState } from "react";
import type { PartnerType, SavedPartner } from "@/types";

/**
 * The inline partner-create layer's open/query state and handlers for the host form.
 *
 * `handleCreated` refuses a partner of a role the host field does not list: the picker
 * could not show it while the form counted the field as filled. The layer stays open,
 * so its type select can fix the role.
 */
export function usePartnerCreateLayer({
  roleTypes,
  onAccepted,
}: {
  roleTypes: readonly PartnerType[];
  onAccepted: (partnerId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const handleCreate = useCallback((nextQuery: string) => {
    setQuery(nextQuery);
    setOpen(true);
  }, []);

  const handleCreated = useCallback(
    (partner: SavedPartner) => {
      if (!roleTypes.includes(partner.type as PartnerType)) return;
      onAccepted(partner.id);
      setOpen(false);
      setQuery("");
    },
    [roleTypes, onAccepted],
  );

  const handleCancel = useCallback(() => {
    setOpen(false);
    setQuery("");
  }, []);

  return { open, query, handleCreate, handleCreated, handleCancel };
}
