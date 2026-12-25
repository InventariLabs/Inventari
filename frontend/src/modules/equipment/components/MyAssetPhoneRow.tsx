import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { PhoneListRow } from "@/module-sdk";
import { AssetStatusBadge } from "@/modules/equipment/components/AssetStatusBadge";
import { getCategoryLabel } from "@/modules/equipment/components/assetUtils";
import type { MyAsset } from "@/modules/equipment/api/equipment_assets";
import { useFormatOrgDay } from "@/hooks/useOrganizationTimezone";
import { formatDate } from "@/utils/helpers";

interface MyAssetPhoneRowProps {
  asset: MyAsset;
  /** Absent for a holder who cannot record a return. */
  onReturn?: () => void;
}

/**
 * One asset the reader holds, on a phone. Every row here is checked out, so
 * the state is named only when it says something else; the warranty is on the
 * asset's page.
 */
export function MyAssetPhoneRow({ asset, onReturn }: MyAssetPhoneRowProps) {
  const { t } = useTranslation("equipment");
  const formatReturnDay = useFormatOrgDay();
  const image = asset.image_url ?? asset.model_image_url;
  const facts = [
    asset.category_name &&
      getCategoryLabel(t, {
        code: asset.category_code,
        name: asset.category_name,
      }),
    asset.serial_number && `SN: ${asset.serial_number}`,
  ].filter(Boolean);
  const overdue =
    asset.expected_return_at !== null &&
    asset.expected_return_at !== undefined &&
    new Date(asset.expected_return_at) < new Date();

  return (
    <PhoneListRow
      title={asset.item_name}
      to={`/equipment/${asset.item_id}`}
      badges={
        asset.equipment_status === "DEPLOYED" ? undefined : (
          <AssetStatusBadge status={asset.equipment_status} />
        )
      }
      leading={
        image ? (
          <img
            src={image}
            alt=""
            loading="lazy"
            className="h-10 w-10 shrink-0 self-center rounded-lg border border-border object-cover"
          />
        ) : undefined
      }
      action={
        onReturn && (
          <Button
            variant="outline"
            size="sm"
            onClick={onReturn}
            aria-label={t("my_assets.returnNamed", { name: asset.item_name })}
          >
            {t("my_assets.return", "Return")}
          </Button>
        )
      }
    >
      {facts.length > 0 && (
        <p className="mt-0.5 break-words text-xs text-on-muted">
          {facts.join(" · ")}
        </p>
      )}
      <p className="mt-0.5 text-xs text-on-muted">
        {t("my_assets.checked_out", "Checked out")}{" "}
        {formatDate(asset.checked_out_at)}
        {asset.expected_return_at && (
          <>
            {" · "}
            <span className={cn(overdue && "font-medium text-on-danger")}>
              {overdue
                ? t("my_assets.overdue", "Overdue")
                : t("my_assets.due", "Due")}{" "}
              {formatReturnDay(asset.expected_return_at)}
            </span>
          </>
        )}
      </p>
    </PhoneListRow>
  );
}
