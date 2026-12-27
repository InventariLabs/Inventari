import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { isOpenedRecord } from "@/modules/inventory/components/items/ItemUseBy";
import type { Item } from "@/types";

import { PackDate, useDaysLeft, usePackAmount } from "./packWords";

/**
 * One pack in a product's card: how much, until when, and where. It opens the
 * pack's own actions, for a reader who has any.
 */
export function PackRow({
  pack,
  place,
  eatFirst,
  onOpen,
}: {
  pack: Item;
  place: string;
  eatFirst: boolean;
  onOpen?: () => void;
}) {
  const { t } = useTranslation("items");
  const amount = usePackAmount()(pack);
  const daysLeft = useDaysLeft()(pack);
  const body = (
    <>
      <span className="whitespace-nowrap text-sm md:text-base font-medium tabular-nums text-on">
        {amount}
      </span>
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-2">
          <PackDate pack={pack} eatFirst={eatFirst} />
          {isOpenedRecord(pack) && (
            <Badge variant="info" className="px-1.5 py-0">
              {t("stock.opened")}
            </Badge>
          )}
        </span>
        <span className="block break-words text-xs text-on-muted">
          {[place, daysLeft].filter(Boolean).join(" · ")}
        </span>
      </span>
    </>
  );
  // The columns are the list's, so the amounts of all packs line up under the
  // widest of them.
  const shape = cn(
    "col-span-full grid min-h-record-row w-full grid-cols-subgrid items-center gap-3 px-3 py-2 text-left",
    eatFirst && "bg-amber-50",
  );

  return (
    <li data-testid="pack-row" className="col-span-full grid grid-cols-subgrid">
      {onOpen ? (
        <Button
          type="button"
          variant="ghost"
          size="content"
          onClick={onOpen}
          // A row of the list rather than a button beside it: square, as wide
          // as the list, its ring inside the list's border.
          className={cn(
            shape,
            "rounded-none font-normal focus-visible:ring-inset focus-visible:ring-offset-0 active:scale-100",
          )}
        >
          {body}
          <ChevronRight
            size={16}
            aria-hidden="true"
            className="text-on-muted"
          />
        </Button>
      ) : (
        <div className={shape}>{body}</div>
      )}
    </li>
  );
}
