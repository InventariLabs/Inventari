import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Monitor,
  Clock,
  ShieldCheck,
  ChevronRight,
  History,
  Info,
  RotateCcw,
} from "lucide-react";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useCanWrite } from "@/hooks/useCanWrite";
import {
  PHONE_QUERY,
  PhoneList,
  PhoneListRow,
  PhoneListTop,
  useMediaQuery,
} from "@/module-sdk";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { AssetStatusBadge } from "@/modules/equipment/components/AssetStatusBadge";
import { MyAssetPhoneRow } from "@/modules/equipment/components/MyAssetPhoneRow";
import { matchesSearch } from "@/modules/shared/lib/matchesSearch";
import type { MyAsset } from "@/modules/equipment/api/equipment_assets";
import { CheckinModal } from "@/modules/equipment/components/CheckinModal";
import {
  useMyAssets,
  useMyAssetHistory,
} from "@/modules/equipment/hooks/useMyAssets";
import LoadingSpinner from "@/components/LoadingSpinner";
import { QueryError } from "@/components/ui/QueryResult";
import { formatDate } from "@/utils/helpers";
import { extractApiError } from "@/lib/errors";
import { useFormatOrgDay } from "@/hooks/useOrganizationTimezone";
import { getCategoryLabel } from "@/modules/equipment/components/assetUtils";

/** The reader's assets on a phone, searched by name, serial and category. */
function MyAssetPhoneList({
  assets,
  onReturn,
}: {
  assets: MyAsset[];
  onReturn?: (asset: MyAsset) => void;
}) {
  const { t } = useTranslation(["equipment", "common"]);
  const [search, setSearch] = useState("");
  const shown = assets.filter((asset) =>
    matchesSearch(
      search,
      asset.item_name,
      asset.serial_number,
      asset.category_name &&
        getCategoryLabel(t, {
          code: asset.category_code,
          name: asset.category_name,
        }),
    ),
  );
  return (
    <div className="space-y-2">
      <PhoneListTop
        search={{
          value: search,
          onChange: setSearch,
          placeholder: t("common:search"),
        }}
        summary={t("list.showing", { count: shown.length })}
        sortLabel={t("list.sort.newest")}
      />
      {shown.length === 0 ? (
        <p className="py-8 text-center text-sm text-on-muted">
          {t("common:noResults")}
        </p>
      ) : (
        <PhoneList>
          {shown.map((asset) => (
            <MyAssetPhoneRow
              key={asset.assignment_id}
              asset={asset}
              onReturn={onReturn && (() => onReturn(asset))}
            />
          ))}
        </PhoneList>
      )}
    </div>
  );
}

export default function MyAssetsPage() {
  const { t } = useTranslation("equipment");
  const { setHeader } = useModulePageHeader();
  const [showHistory, setShowHistory] = useState(false);
  // Checking in is `equipment:write` on the API, and it is the right key: a
  // return is somebody receiving the unit back and recording its condition,
  // not the holder declaring it gone. So the holder who does hold the key
  // gets the action here, and the holder who does not gets told who does —
  // rather than a screen that ends at reading with no word about why.
  const canWrite = useCanWrite("equipment");
  const isPhone = useMediaQuery(PHONE_QUERY);
  const [returning, setReturning] = useState<{
    id: string;
    item_name: string;
    holder_name?: string | null;
    holder_kind?: "person" | "location" | null;
  } | null>(null);

  const {
    data: assets = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useMyAssets();
  // The return day is pinned to the organization's calendar; it prints in the
  // same numeric form as the other dates of the card.
  const formatReturnDay = useFormatOrgDay();
  const {
    data: history = [],
    isLoading: historyLoading,
    isError: historyError,
    error: historyFailure,
    refetch: refetchHistory,
  } = useMyAssetHistory();

  useEffect(() => {
    setHeader({
      title: t("my_assets.title", "My Assets"),
      subtitle: t("my_assets.subtitle", "Assets currently assigned to you"),
    });
  }, [setHeader, t]);

  const startReturn = (asset: MyAsset) =>
    setReturning({
      id: asset.assignment_id,
      item_name: asset.item_name,
      // The payload names the holder; this is the holder's
      // own list, so a payload that does not reads "You"
      // instead of leaving "Assigned to:" with no tail.
      holder_name: asset.holder_name ?? t("assignments.you"),
      holder_kind: asset.holder_kind,
    });

  if (isError) {
    return (
      <QueryError
        error={error}
        title={t("my_assets.load_failed")}
        message={extractApiError(error, t("my_assets.load_failed_desc"))}
        onRetry={() => refetch()}
      />
    );
  }

  if (isLoading) {
    return <LoadingSpinner />;
  }

  const conditionLabel = (h: { checkin_condition: string }) =>
    t(`assignments.condition_${h.checkin_condition.toLowerCase()}`, {
      defaultValue: h.checkin_condition,
    });

  return (
    <div className="space-y-4 md:space-y-6">
      {assets.length === 0 ? (
        <Card className="p-8 text-center">
          <Monitor size={48} className="text-on-muted/40 mb-4 mx-auto" />
          <h3 className="text-base md:text-lg font-semibold text-on mb-1">
            {t("my_assets.empty", "No assets assigned to you")}
          </h3>
          <p className="text-sm text-on-muted">
            {t(
              "my_assets.empty_hint",
              "Assets checked out to you will appear here.",
            )}
          </p>
        </Card>
      ) : isPhone ? (
        <MyAssetPhoneList
          assets={assets}
          onReturn={canWrite ? startReturn : undefined}
        />
      ) : (
        <div className="space-y-3">
          {assets.map((asset) => (
            <Card
              key={asset.assignment_id}
              className="p-4 hover:bg-surface-secondary transition-colors group"
            >
              <div className="flex items-start gap-2">
                <Link
                  to={`/equipment/${asset.item_id}`}
                  className="flex flex-1 min-w-0 items-start gap-4 cursor-pointer"
                >
                  {(asset.image_url ?? asset.model_image_url) ? (
                    <img
                      src={asset.image_url ?? asset.model_image_url ?? ""}
                      alt={asset.item_name}
                      loading="lazy"
                      className="h-12 w-12 rounded-lg object-cover flex-shrink-0"
                    />
                  ) : (
                    <div className="h-12 w-12 rounded-lg bg-surface-secondary flex items-center justify-center flex-shrink-0">
                      <Monitor size={20} className="text-on-muted" />
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="mb-1 flex flex-wrap items-center gap-2">
                      <h4 className="row-name grow basis-40 text-sm font-medium">
                        {asset.item_name}
                      </h4>
                      <span className="shrink-0">
                        <AssetStatusBadge status={asset.equipment_status} />
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-on-muted">
                      {asset.category_name && (
                        <span>
                          {getCategoryLabel(t, {
                            code: asset.category_code,
                            name: asset.category_name,
                          })}
                        </span>
                      )}
                      {asset.serial_number && (
                        <span className="row-name">
                          SN: {asset.serial_number}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2 text-xs text-on-muted">
                      <span className="flex items-center gap-1">
                        <Clock size={12} />
                        {t("my_assets.checked_out", "Checked out")}{" "}
                        {formatDate(asset.checked_out_at)}
                      </span>
                      {asset.expected_return_at && (
                        <span className="flex items-center gap-1">
                          {new Date(asset.expected_return_at) < new Date()
                            ? t("my_assets.overdue", "Overdue")
                            : t("my_assets.due", "Due")}{" "}
                          {formatReturnDay(asset.expected_return_at)}
                        </span>
                      )}
                      {asset.warranty_until && (
                        <span className="flex items-center gap-1">
                          <ShieldCheck size={12} />
                          {t("my_assets.warranty", "Warranty")}{" "}
                          {formatDate(asset.warranty_until)}
                        </span>
                      )}
                    </div>
                  </div>
                  <ChevronRight
                    size={16}
                    className="text-on-muted group-hover:text-on transition-colors flex-shrink-0 mt-2"
                  />
                </Link>
                {canWrite && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="flex-shrink-0"
                    leftIcon={<RotateCcw size={14} />}
                    aria-label={t("my_assets.returnNamed", {
                      name: asset.item_name,
                    })}
                    onClick={() => startReturn(asset)}
                  >
                    {t("my_assets.return", "Return")}
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {assets.length > 0 && !canWrite && (
        <p className="flex items-start gap-2 text-xs text-on-muted">
          <Info size={14} className="flex-shrink-0 mt-0.5" />
          {t(
            "my_assets.who_returns",
            "A return is recorded by whoever receives the unit back — ask the person who looks after equipment to check it in, or to log a fault.",
          )}
        </p>
      )}

      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-on-muted flex items-center gap-2">
          <History size={14} />
          {t("my_assets.history_title", "Assignment History")}
        </h3>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setShowHistory(!showHistory)}
        >
          {showHistory
            ? t("my_assets.hide_history", "Hide")
            : t("my_assets.show_history", "Show")}
        </Button>
      </div>

      {showHistory && (
        <>
          {historyError ? (
            <QueryError
              error={historyFailure}
              onRetry={() => refetchHistory()}
            />
          ) : historyLoading ? (
            <LoadingSpinner />
          ) : history.length === 0 ? (
            <p className="text-xs text-on-muted text-center py-4">
              {t("my_assets.no_history", "No past assignments")}
            </p>
          ) : isPhone ? (
            <PhoneList>
              {history.map((h) => (
                <PhoneListRow
                  key={h.assignment_id}
                  title={h.item_name}
                  to={`/equipment/${h.item_id}`}
                  subValue={
                    h.checkin_condition &&
                    conditionLabel({ checkin_condition: h.checkin_condition })
                  }
                >
                  <p className="mt-0.5 text-xs text-on-muted">
                    {formatDate(h.checked_out_at)} —{" "}
                    {h.checked_in_at ? formatDate(h.checked_in_at) : "…"}
                  </p>
                </PhoneListRow>
              ))}
            </PhoneList>
          ) : (
            <div className="space-y-2">
              {history.map((h) => (
                <div
                  key={h.assignment_id}
                  className="flex items-center justify-between text-sm px-2 py-2 border-b border-border last:border-0"
                >
                  <div>
                    <Link
                      to={`/equipment/${h.item_id}`}
                      className="font-medium hover:underline"
                    >
                      {h.item_name}
                    </Link>
                    <p className="text-xs text-on-muted">
                      {formatDate(h.checked_out_at)} —{" "}
                      {h.checked_in_at ? formatDate(h.checked_in_at) : "…"}
                    </p>
                  </div>
                  {h.checkin_condition && (
                    <span className="text-xs text-on-muted">
                      {conditionLabel({
                        checkin_condition: h.checkin_condition,
                      })}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {returning && (
        <CheckinModal
          assignment={returning}
          byHolder
          onClose={() => setReturning(null)}
        />
      )}
    </div>
  );
}
