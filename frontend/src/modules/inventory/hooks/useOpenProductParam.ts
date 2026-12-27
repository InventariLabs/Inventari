import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { hasHistoryToPop } from "@/module-sdk";

/**
 * The list's product dialog, kept in the address as `?open=<id>`.
 *
 * A dialog that came with the address (an overview row links here) closes by going back
 * to that link; with no earlier history entry (typed or bookmarked) it closes in place.
 * A product opened from the list adds an entry of its own, so Back closes the dialog
 * and keeps the list; the dialog follows the address in both directions.
 *
 * `&at=expiry` opens at the expiry date and belongs to that one link: the next product
 * opened from the list starts at the top.
 *
 * The address is written through the list's queue (`writeParams` of `useFilteredList`),
 * so a chip tapped and a product opened at once both stay in it.
 */
export function useOpenProductParam(
  writeParams: (
    edit: (next: URLSearchParams) => void,
    write?: { push?: boolean },
  ) => void,
): [string | null, (id: string | null) => void] {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [openId, setOpenId] = useState<string | null>(() =>
    searchParams.get("open"),
  );
  const openedByLink = useRef(
    searchParams.get("open") !== null && hasHistoryToPop(location),
  );
  // Back, forward or a link moves the address under the dialog: it follows.
  const addressOpen = searchParams.get("open");
  useEffect(() => {
    setOpenId(addressOpen);
    if (addressOpen === null) openedByLink.current = false;
  }, [addressOpen]);

  const setOpen = useCallback(
    (id: string | null) => {
      const closingLinkedDialog = id === null && openedByLink.current;
      openedByLink.current = false;
      if (closingLinkedDialog) {
        navigate(-1);
        return;
      }
      // Opening from the list adds the entry that closing pops again.
      const opening = id !== null && openId === null;
      if (opening) openedByLink.current = true;
      setOpenId(id);
      writeParams(
        (next) => {
          next.delete("at");
          if (id) next.set("open", id);
          else next.delete("open");
        },
        { push: opening },
      );
    },
    [navigate, openId, writeParams],
  );

  return [openId, setOpen];
}
