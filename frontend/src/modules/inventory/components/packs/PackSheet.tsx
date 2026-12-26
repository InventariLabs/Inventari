import { useTranslation } from "react-i18next";
import {
  ArrowLeftRight,
  Edit2,
  Minus,
  PackageOpen,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Sheet";
import { isOpenedRecord } from "@/modules/inventory/components/items/ItemUseBy";
import type { Item } from "@/types";

import { PackDate, usePackAmount } from "./packWords";

export type PackStep = "consume" | "open" | "move" | "correct" | "throw";

/** What can be done with one pack of a product. */
export function PackSheet({
  pack,
  productName,
  place,
  eatFirst,
  canMove,
  onStep,
  onClose,
}: {
  pack: Item;
  productName: string;
  place: string;
  eatFirst: boolean;
  /** A move is a choice of place, which not every role may read. */
  canMove: boolean;
  onStep: (step: PackStep) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("items");
  const amount = usePackAmount()(pack);
  const title = t("packs.title", { amount });
  const row = (
    step: PackStep,
    Icon: React.ElementType,
    label: string,
    danger = false,
  ) => (
    <Button
      variant={danger ? "ghostDanger" : "ghost"}
      size="lg"
      className="w-full justify-start gap-3 px-2 font-normal"
      onClick={() => onStep(step)}
    >
      <Icon size={18} aria-hidden="true" />
      {label}
    </Button>
  );

  return (
    <Sheet open onClose={onClose} zIndex="modal-nested" aria-label={title}>
      <SheetHeader title={title} onClose={onClose} />
      <SheetBody className="space-y-3 p-5">
        <p className="break-words text-sm text-on-muted">
          {[productName, place].filter(Boolean).join(" · ")}
        </p>
        <div className="rounded-xl bg-surface-raised px-3 py-2.5">
          <PackDate pack={pack} eatFirst={eatFirst} wording="validUntil" />
        </div>
        <Button size="lg" className="w-full" onClick={() => onStep("consume")}>
          <Minus size={18} aria-hidden="true" />
          {t("packs.use")}
        </Button>
        <div className="-mx-2">
          {!isOpenedRecord(pack) &&
            !pack.serial_number &&
            row("open", PackageOpen, t("packs.openedToday"))}
          {canMove && row("move", ArrowLeftRight, t("packs.move"))}
          {row("correct", Edit2, t("packs.correct"))}
          <div className="mt-2 border-t border-border pt-2">
            {row("throw", Trash2, t("packs.throwAway"), true)}
          </div>
        </div>
      </SheetBody>
    </Sheet>
  );
}
