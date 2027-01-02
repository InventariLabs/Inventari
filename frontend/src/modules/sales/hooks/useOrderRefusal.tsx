import { useCallback, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import {
  Button,
  ConfirmDialog,
  LocationCombobox,
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
  extractApiError,
  extractApiErrorCode,
  useHasPermission,
  useNavLeaveGuard,
} from "@/module-sdk";

import { DISPATCH_SCOPE } from "../lib/dispatchScope";
import { useSaveSettings } from "./useSales";

const NO_DISPATCH_LOCATION = "SALES_NO_DISPATCH_LOCATION";
const TAX_ID_REQUIRED = "SALES_TAX_ID_REQUIRED";

type PendingDispatch = {
  message: string;
  retry: () => void;
};

/**
 * How a refused order action is answered.
 *
 * - A missing dispatch location: whoever may save the setting chooses it where the
 *   refusal appeared, and the action is retried; anyone else is told who can choose it.
 * - A missing customer tax ID: a link to that customer, asking before it leaves typed
 *   work.
 * - Anything else is said as the API wrote it.
 */
export function useOrderRefusal(partnerId?: string | null) {
  const { t } = useTranslation("sales");
  const navigate = useNavigate();
  const saveSettings = useSaveSettings();
  const canManage = useHasPermission("sales:manage");
  const { guardNavigate, confirmDialogProps } = useNavLeaveGuard();
  const [pending, setPending] = useState<PendingDispatch | null>(null);
  const [place, setPlace] = useState("");

  const close = () => {
    setPending(null);
    setPlace("");
  };

  const handleRefusal = useCallback(
    (error: unknown, retry: () => void, fallback?: string) => {
      const reason = fallback ?? t("common:errors.actionFailed");
      const code = extractApiErrorCode(error);
      if (code === NO_DISPATCH_LOCATION) {
        if (canManage) {
          setPlace("");
          setPending({
            message: extractApiError(error, t("settings.hint")),
            retry,
          });
          return;
        }
        toast.error(extractApiError(error, reason), {
          description: t("errors.dispatchNeedsManager"),
        });
        return;
      }
      if (code === TAX_ID_REQUIRED && partnerId) {
        toast.error(extractApiError(error, reason), {
          action: {
            label: t("errors.openCustomer"),
            onClick: () =>
              guardNavigate(() => navigate(`/partners?edit=${partnerId}`)),
          },
        });
        return;
      }
      toast.error(extractApiError(error, reason));
    },
    [canManage, guardNavigate, navigate, partnerId, t],
  );

  const refusalSheet = (
    <>
      <ConfirmDialog {...confirmDialogProps} />
      {pending ? (
        <Sheet
          open
          onClose={close}
          maxWidth="md"
          aria-label={t("settings.dispatch")}
          zIndex="modal-nested"
        >
          <SheetHeader title={t("settings.dispatch")} onClose={close} />
          <SheetBody className="flex flex-col gap-4 p-5">
            <p className="m-0 text-sm text-on-secondary">{pending.message}</p>
            <LocationCombobox
              id="sales-dispatch-location-choice"
              scope={DISPATCH_SCOPE}
              label={t("settings.dispatch")}
              title={t("settings.dispatch")}
              value={place}
              onChange={setPlace}
              placeholder={t("settings.choose")}
              searchPlaceholder={t("common.search")}
              emptyMessage={t("common.noResults")}
            />
          </SheetBody>
          <SheetFooter>
            <SheetActions>
              <Button variant="outline" onClick={close}>
                {t("common.cancel")}
              </Button>
              <Button
                disabled={!place}
                isLoading={saveSettings.isPending}
                onClick={() => {
                  const retry = pending.retry;
                  saveSettings.mutate(place, {
                    onSuccess: () => {
                      close();
                      retry();
                    },
                  });
                }}
              >
                {t("detail.confirm")}
              </Button>
            </SheetActions>
          </SheetFooter>
        </Sheet>
      ) : null}
    </>
  );

  return { handleRefusal, refusalSheet };
}
