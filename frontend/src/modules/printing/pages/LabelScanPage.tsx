import { useParams, useNavigate, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  QrCode,
  Scan,
  Package,
  CheckCircle,
  AlertCircle,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardTitle } from "@/components/ui/Card";
import { QueryError, StaleRecordNotice } from "@/components/ui/QueryResult";
import { apiErrorStatus, isNotFoundError } from "@/lib/errors";
import { makeTDynamic } from "@/lib/i18nHelpers";
import { useCanWrite } from "@/hooks/useCanWrite";
import { hasHistoryToPop, useDocumentTitle } from "@/module-sdk";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { useLabelScan } from "@/modules/printing/hooks/useLabelScan";

/** The label's code once known; the "not found" heading when it is not. */
function scanTitle(
  code: string | undefined,
  labelCode: string | undefined,
  error: unknown,
  notFound: string,
): string | undefined {
  // A label an earlier read brought keeps its name whatever failed since.
  if (labelCode) return labelCode;
  return error && !isNotFoundError(error) ? code : notFound;
}

export default function LabelScanPage() {
  const { code } = useParams<{ code: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useTranslation(["labels", "common", "scan"]);
  // The line under the status arrives as a catalogue key and its values, since the
  // server does not know the reader's language.
  const tDynamic = makeTDynamic(t);
  // Assigning a label creates the product it will name, and the label pool rides on
  // `items:write`. Offered only to readers who can assign: the scan screen would refuse
  // the others before the form opens.
  const canWrite = useCanWrite("items");

  const { data, isLoading, error, refetch } = useLabelScan(code!);
  // The screen draws its own headings outside PageHeader, so it names itself.
  useDocumentTitle(
    isLoading
      ? null
      : scanTitle(code, data?.label_code, error, t("labels:scanNotFound")),
  );
  // A printed QR code opens this screen in a fresh tab, with nothing in its history to
  // go back to: Back then goes home.
  const goBack = () =>
    hasHistoryToPop(location) ? navigate(-1) : navigate("/", { replace: true });

  if (isLoading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center bg-surface">
        <div className="text-center">
          <Loader2
            className="animate-spin mx-auto mb-4 text-primary-600"
            size={40}
          />
          <p className="text-on-secondary">
            {t("common:messages.loading", { defaultValue: "Loading…" })}
          </p>
        </div>
      </div>
    );
  }

  // A failed request must not say the label does not exist: offering to make a new one
  // would put a second sticker on a thing that already has one.
  if (error && !isNotFoundError(error) && !data) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center bg-surface p-6">
        <Card className="max-w-sm w-full p-8">
          <p className="text-on-secondary mb-4 text-center font-mono text-sm">
            {code}
          </p>
          {/* Past the per-minute allowance an immediate retry is refused too, so say
              to wait. */}
          <QueryError
            error={error}
            onRetry={refetch}
            message={
              apiErrorStatus(error) === 429 ? t("scan:tooManyScans") : undefined
            }
          />
          <div className="text-center">
            <Button variant="outline" onClick={goBack}>
              {t("common:actions.back", { defaultValue: "Go back" })}
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center bg-surface p-6">
        <Card className="max-w-sm w-full p-8 text-center">
          <AlertCircle className="mx-auto mb-4 text-red-500" size={48} />
          {/* The shell draws no title here: the screen names itself. */}
          <CardTitle as="h1" className="text-xl max-md:text-xl">
            {t("labels:scanNotFound")}
          </CardTitle>
          <p className="text-on-secondary mb-2 font-mono text-sm">{code}</p>
          <p className="text-on-muted text-sm mb-4 md:mb-6">
            {canWrite
              ? t("labels:scanNotFoundDesc")
              : t("labels:scanNotFoundReadOnlyDesc")}
          </p>
          <div className="flex flex-col gap-3">
            <Button onClick={() => navigate("/inventory/labels")}>
              {t("labels:viewPool", { defaultValue: "Label pool" })}
            </Button>
            <Button variant="outline" onClick={goBack}>
              {t("common:actions.back", { defaultValue: "Go back" })}
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  const isAssigned =
    data.status === "assigned" || data.status === "product_stock";
  const shortCode = data.label_code;

  return (
    <div className="min-h-[60vh] bg-surface flex items-center justify-center p-6">
      <Card className="max-w-sm w-full p-8 text-center shadow-lg">
        <StaleRecordNotice
          className="mb-4 justify-center"
          error={error}
          onRetry={() => void refetch()}
        />
        <div
          className={`mx-auto mb-6 w-20 h-20 rounded-2xl flex items-center justify-center ${
            isAssigned
              ? "bg-accent-50 text-accent-600"
              : "bg-amber-50 text-amber-600"
          }`}
        >
          {isAssigned ? <Package size={40} /> : <QrCode size={40} />}
        </div>

        <div className="inline-flex items-center gap-2 mb-3">
          {isAssigned ? (
            <CheckCircle size={16} className="text-accent-500" />
          ) : (
            <AlertCircle size={16} className="text-amber-500" />
          )}
          <span
            className={`text-sm font-semibold uppercase tracking-wider ${
              isAssigned ? "text-accent-600" : "text-amber-600"
            }`}
          >
            {/* "Archived" is what the pool calls a label whose product was archived. */}
            {isAssigned
              ? t("labels:statusAssigned")
              : data.status === "archived"
                ? t("labels:filters.statusArchived")
                : t("labels:statusUnassigned", {
                    defaultValue: "Not assigned",
                  })}
          </span>
        </div>

        <CardTitle
          as="h1"
          className="font-mono text-xl max-md:text-xl font-bold mb-2"
          data-testid="label-short-code"
        >
          {shortCode}
        </CardTitle>

        {data.item && (
          <p className="text-on-secondary mb-1 font-medium">{data.item.name}</p>
        )}
        {data.message_key && (
          <p className="text-on-muted text-sm mb-4 md:mb-6">
            {tDynamic(
              data.message_key,
              (data.message_params ?? {}) as Record<string, unknown>,
            )}
          </p>
        )}

        <div className="flex flex-col gap-3 mt-4 md:mt-6">
          {/* On an assigned label the button opens the item's quick actions, a read;
              only the unassigned case is a write. */}
          {(isAssigned || canWrite) && (
            <Button
              data-testid="label-assign-btn"
              onClick={() =>
                navigate(
                  `/inventory/scan?code=${encodeURIComponent(shortCode)}`,
                )
              }
              leftIcon={<Scan size={16} />}
            >
              {isAssigned
                ? t("labels:openScanActions", {
                    defaultValue: "View / Actions",
                  })
                : t("labels:assignLabel", { defaultValue: "Assign to item" })}
            </Button>
          )}
          {!isAssigned && !canWrite && <ReadOnlyNotice module="items" />}
          <Button variant="ghost" onClick={() => navigate("/inventory/labels")}>
            {t("labels:viewPool", { defaultValue: "Label pool" })}
          </Button>
        </div>
      </Card>
    </div>
  );
}
