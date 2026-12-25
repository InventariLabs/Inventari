import { useTranslation } from "react-i18next";

import {
  Button,
  SheetActions,
  SheetBody,
  SheetFooter,
  formatQuantityLocalized,
} from "@/module-sdk";

import type { Order, OrderLine } from "../api/sales";
import { useSupplierOrder } from "../hooks/useSupplierOrder";

/** No source to promise from: says what can be done about the line instead. */
export function NothingToPromise({
  order,
  line,
  quantity,
  onClose,
}: {
  order: Order;
  line: OrderLine;
  quantity: number;
  onClose: () => void;
}) {
  const { t } = useTranslation("sales");
  const supplier = useSupplierOrder(order, line);
  return (
    <>
      <SheetBody className="p-5">
        <p className="m-0 text-sm text-on-secondary">
          {supplier.offered ? t("promise.noneOrder") : t("promise.none")}
        </p>
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button variant="outline" onClick={onClose}>
            {t("common:actions.close")}
          </Button>
          {supplier.offered ? (
            <Button
              isLoading={supplier.isPending}
              onClick={() => supplier.place(onClose)}
            >
              {t("promise.order", {
                quantity: formatQuantityLocalized(t, quantity, line.unit),
              })}
            </Button>
          ) : null}
        </SheetActions>
      </SheetFooter>
    </>
  );
}
