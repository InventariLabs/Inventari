import { memo, useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Trash2, Truck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { useCanManage } from "@/hooks/useCanWrite";
import { usePageSavePart } from "@/module-sdk";
import {
  useDocumentProfile,
  useUpdateDocumentProfile,
} from "@/modules/warehouse/hooks/useDocumentProfile";
import { SettingsSectionHeader } from "../SettingsSectionHeader";

interface Row {
  key: number;
  carrier: string;
  url: string;
}

const toRows = (templates: Record<string, string> | null | undefined): Row[] =>
  Object.entries(templates ?? {}).map(([carrier, url], key) => ({
    key,
    carrier,
    url,
  }));

const toTemplates = (rows: Row[]): Record<string, string> =>
  Object.fromEntries(
    rows
      .filter((row) => row.carrier.trim() || row.url.trim())
      .map((row) => [row.carrier.trim(), row.url.trim()]),
  );

const sameTemplates = (a: Record<string, string>, b: Record<string, string>) =>
  JSON.stringify(Object.entries(a)) === JSON.stringify(Object.entries(b));

/** One carrier's line, drawn again only when what it shows changes. */
const CarrierLine = memo(function CarrierLine({
  row,
  canManage,
  onEdit,
  onRemove,
}: {
  row: Row;
  canManage: boolean;
  onEdit: (key: number, change: Partial<Row>) => void;
  onRemove: (key: number) => void;
}) {
  const { t } = useTranslation("warehouse");
  return (
    // In a narrow card the bin ends the carrier's line and the link takes the next.
    <div className="field-row grid grid-cols-[12rem_1fr_auto] gap-2 [@container(max-width:27.99rem)]:grid-cols-[minmax(0,1fr)_auto]">
      <Input
        label={t("shipping.carrier")}
        value={row.carrier}
        maxLength={100}
        disabled={!canManage}
        wrapperClassName={
          canManage
            ? undefined
            : "[@container(max-width:27.99rem)]:col-span-full"
        }
        onChange={(e) => onEdit(row.key, { carrier: e.target.value })}
      />
      <Input
        label={t("shipping.linkTemplate")}
        value={row.url}
        maxLength={500}
        inputMode="url"
        placeholder="https://…?number={tracking_number}"
        wrapperClassName="[@container(max-width:27.99rem)]:col-span-full [@container(max-width:27.99rem)]:row-start-2"
        disabled={!canManage}
        onChange={(e) => onEdit(row.key, { url: e.target.value })}
      />
      {canManage && (
        <Button
          variant="ghost"
          size="icon"
          className="[@container(max-width:27.99rem)]:col-start-2 [@container(max-width:27.99rem)]:row-start-1"
          aria-label={t("shipping.linkRemove", {
            carrier: row.carrier || "—",
          })}
          onClick={() => onRemove(row.key)}
        >
          <Trash2 size={16} />
        </Button>
      )}
    </div>
  );
});

/**
 * The organization's own tracking links, read before the ones the app knows: a
 * carrier name and its tracking page, with `{tracking_number}` where the number
 * goes.
 *
 * It keeps its own rows and writes only this field when the page's Save runs,
 * so neither it nor the profile form can overwrite what the other holds. The
 * server checks each link and names the carrier whose link it refuses.
 */
export function TrackingLinksSection() {
  const { t } = useTranslation("warehouse");
  const canManage = useCanManage("warehouse");
  const { data: profile } = useDocumentProfile();
  const update = useUpdateDocumentProfile();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [nextKey, setNextKey] = useState(1000);

  useEffect(() => {
    if (profile && rows === null)
      setRows(toRows(profile.tracking_url_templates));
  }, [profile, rows]);

  const saved = toTemplates(toRows(profile?.tracking_url_templates));
  const drafted = toTemplates(rows ?? []);
  const dirty = rows !== null && !sameTemplates(saved, drafted);

  const save = async () => {
    const answer = await update.mutateAsync({
      tracking_url_templates: drafted,
    });
    setRows(toRows(answer.tracking_url_templates));
  };
  usePageSavePart("trackingLinks", dirty, save);

  const edit = useCallback(
    (key: number, change: Partial<Row>) =>
      setRows(
        (held) =>
          held &&
          held.map((row) => (row.key === key ? { ...row, ...change } : row)),
      ),
    [],
  );
  const remove = useCallback(
    (key: number) =>
      setRows((held) => held && held.filter((row) => row.key !== key)),
    [],
  );

  if (!profile || rows === null) return null;

  const addCarrier = canManage && (
    <Button
      variant="outline"
      size="sm"
      leftIcon={<Plus size={16} />}
      onClick={() => {
        setRows([...rows, { key: nextKey, carrier: "", url: "" }]);
        setNextKey(nextKey + 1);
      }}
    >
      {t("shipping.linkAdd")}
    </Button>
  );

  return (
    <section>
      <SettingsSectionHeader
        title={t("shipping.linksTitle")}
        hint={t("shipping.linksHint")}
      />
      {rows.length === 0 ? (
        <EmptyState
          icon={Truck}
          title={t("shipping.linksNone")}
          primaryAction={addCarrier}
        />
      ) : (
        <Card>
          <CardContent className="p-4 sm:p-6 space-y-3 [container-type:inline-size]">
            {rows.map((row) => (
              <CarrierLine
                key={row.key}
                row={row}
                canManage={canManage}
                onEdit={edit}
                onRemove={remove}
              />
            ))}
            {canManage && (
              <p className="text-xs text-on-secondary">
                {t("shipping.linksTokenHint")}{" "}
                <code className="font-mono">{"{tracking_number}"}</code>
              </p>
            )}
            {addCarrier}
          </CardContent>
        </Card>
      )}
    </section>
  );
}
