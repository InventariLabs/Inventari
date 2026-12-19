import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Trash2, Wrench } from "lucide-react";

import {
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  NativeSelect,
  QueryResult,
  ReadOnlyNotice,
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
  extractApiError,
  extractApiErrorRows,
  formatDateInZone,
  useCanWrite,
  useModulePageHeader,
  useOrganizationTimezone,
} from "@/module-sdk";

import { BufferRulesSection } from "../components/BufferRulesSection";
import { DateTimeField } from "../components/DateTimeField";
import { RentalsTabs } from "../components/RentalsTabs";
import {
  useBlocks,
  useBufferRules,
  useCreateBlock,
  useRentalCategories,
  useDeleteBlock,
  useModels,
  useRentalAssets,
  useSetBufferRule,
} from "../hooks/useRentals";
import { addDays, isoToWall, wallTimeToIso } from "../lib/datetime";
import { holdText } from "../lib/hold";

const SOURCE_KEYS: Record<string, string> = {
  MANUAL: "blocks.source.manual",
  SERVICE: "blocks.source.service",
};

const HOUR_MS = 60 * 60 * 1000;

/** From the next full hour to the following afternoon: never a start already past. */
function upcomingWindow(timezone?: string) {
  const next = new Date(Math.ceil(Date.now() / HOUR_MS) * HOUR_MS);
  const start = isoToWall(next.toISOString(), timezone);
  return {
    startDate: start.date,
    startTime: start.time,
    endDate: addDays(start.date, 1),
    endTime: "16:00",
  };
}

type BlockConflict = {
  borrower_name: string;
  held_from: string;
  held_until: string | null;
};

/** What the sheet says about a refused block: the bookings in the way, or the reason. */
type Refusal = { conflicts: BlockConflict[] } | { message: string };

export default function BlocksPage() {
  const { t } = useTranslation("rentals");
  const { setHeader } = useModulePageHeader();
  const timezone = useOrganizationTimezone();
  const canWrite = useCanWrite("rentals");
  const assets = useRentalAssets("");
  const models = useModels();
  const categories = useRentalCategories();
  const blocks = useBlocks({ limit: 100 });
  const rules = useBufferRules();
  const deleteBlock = useDeleteBlock();
  const setRule = useSetBufferRule();
  const optionsFailed = assets.isError || models.isError || categories.isError;
  const [open, setOpen] = useState(false);
  const [toDelete, setToDelete] = useState<{
    id: string;
    name: string;
  } | null>(null);

  useEffect(() => {
    setHeader({
      beforeHeader: <RentalsTabs />,
      title: t("title"),
      actions: (
        <Button
          type="button"
          variant="primary"
          disabled={!canWrite}
          onClick={() => setOpen(true)}
        >
          <Plus className="mr-1.5 h-4 w-4" />
          {t("blocks.newBlock")}
        </Button>
      ),
    });
  }, [setHeader, t, canWrite]);

  return (
    <div className="flex flex-col gap-5">
      <ReadOnlyNotice module="rentals" />
      {optionsFailed ? (
        <p
          role="alert"
          className="m-0 rounded-lg bg-red-50 p-3 text-sm text-on-danger"
        >
          {t("errors.loadChoices")}
        </p>
      ) : null}
      <section className="overflow-hidden rounded-xl border border-border bg-surface-card">
        <h2 className="border-b border-border px-4 py-3.5 text-base font-semibold">
          {t("blocks.title")}
        </h2>
        <QueryResult query={blocks}>
          {(page) =>
            page.items.length === 0 ? (
              <EmptyState
                variant="compact"
                className="rounded-none border-0 shadow-none"
                icon={Wrench}
                title={t("blocks.empty")}
                description={t("blocks.emptyHint")}
              />
            ) : (
              page.items.map((block) => (
                <div
                  key={block.id}
                  className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3.5 last:border-b-0"
                >
                  <div className="min-w-0 flex-1 basis-56">
                    <span className="block text-sm font-semibold">
                      {block.item_name}
                    </span>
                    <span className="block text-sm text-on-muted">
                      {block.reason}
                    </span>
                  </div>
                  <span className="text-sm text-on-secondary">
                    {formatDateInZone(block.starts_at, timezone)} –{" "}
                    {formatDateInZone(block.ends_at, timezone)}
                  </span>
                  <span className="rounded-full bg-surface-raised px-2.5 py-1 text-xs font-medium text-on-secondary">
                    {t(SOURCE_KEYS[block.source])}
                  </span>
                  <Button
                    type="button"
                    variant="ghostDanger"
                    size="icon"
                    aria-label={t("blocks.deleteNamed", {
                      name: block.item_name,
                    })}
                    disabled={!canWrite}
                    onClick={() =>
                      setToDelete({ id: block.id, name: block.item_name })
                    }
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))
            )
          }
        </QueryResult>
      </section>

      <BufferRulesSection
        rules={rules.data}
        models={models.data ?? []}
        categories={categories.data ?? []}
        canWrite={canWrite}
        onSave={(data, onSaved) => setRule.mutate(data, { onSuccess: onSaved })}
      />

      {/* Mounted per opening, so a saved or abandoned block leaves no field
          filled for the next one. */}
      {open ? (
        <BlockSheet
          onClose={() => setOpen(false)}
          assets={assets.data ?? []}
          timezone={timezone}
          canWrite={canWrite}
        />
      ) : null}

      <ConfirmDialog
        open={toDelete !== null}
        title={t("blocks.delete")}
        message={t("blocks.deleteConfirmMessage", {
          name: toDelete?.name ?? "",
        })}
        confirmLabel={t("blocks.delete")}
        cancelLabel={t("form.cancel")}
        variant="danger"
        errorFallback={t("errors.generic")}
        onConfirm={async () => {
          if (!toDelete) return;
          await deleteBlock.mutateAsync(toDelete.id);
          setToDelete(null);
        }}
        onCancel={() => setToDelete(null)}
      />
    </div>
  );
}

function BlockSheet({
  onClose,
  assets,
  timezone,
  canWrite,
}: {
  onClose: () => void;
  assets: { id: string; name: string }[];
  timezone?: string;
  canWrite: boolean;
}) {
  const { t } = useTranslation("rentals");
  const [initial] = useState(() => upcomingWindow(timezone));
  const [itemId, setItemId] = useState("");
  const [startDate, setStartDate] = useState(initial.startDate);
  const [startTime, setStartTime] = useState(initial.startTime);
  const [endDate, setEndDate] = useState(initial.endDate);
  const [endTime, setEndTime] = useState(initial.endTime);
  const [reason, setReason] = useState("");
  const create = useCreateBlock();
  const [refusal, setRefusal] = useState<Refusal | null>(null);

  return (
    <Sheet
      open
      onClose={onClose}
      maxWidth="lg"
      aria-label={t("blocks.newBlock")}
    >
      <SheetHeader title={t("blocks.newBlock")} onClose={onClose} />
      <SheetBody className="p-5">
        <div className="flex flex-col gap-4">
          <NativeSelect
            label={t("blocks.asset")}
            value={itemId}
            onChange={(event) => setItemId(event.target.value)}
          >
            <option value="">{t("form.chooseAsset")}</option>
            {assets.map((asset) => (
              <option key={asset.id} value={asset.id}>
                {asset.name}
              </option>
            ))}
          </NativeSelect>
          <div className="field-row grid grid-cols-1 gap-3 sm:grid-cols-2">
            <DateTimeField
              id="block-start"
              label={t("blocks.from")}
              date={startDate}
              time={startTime}
              onDateChange={setStartDate}
              onTimeChange={setStartTime}
            />
            <DateTimeField
              id="block-end"
              label={t("blocks.until")}
              date={endDate}
              time={endTime}
              onDateChange={setEndDate}
              onTimeChange={setEndTime}
            />
          </div>
          <Input
            label={t("blocks.reason")}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            required
          />
          {refusal && "message" in refusal ? (
            <p
              role="alert"
              className="m-0 rounded-lg bg-red-50 p-3 text-sm text-on-danger"
            >
              {refusal.message}
            </p>
          ) : null}
          {refusal && "conflicts" in refusal ? (
            <div
              role="alert"
              className="rounded-lg bg-red-50 p-3 text-sm text-on-danger"
            >
              <p className="m-0 font-semibold">{t("blocks.bookingInTheWay")}</p>
              <ul className="m-0 mt-1 list-disc pl-4 text-xs">
                {refusal.conflicts.map((conflict, index) => (
                  <li key={index}>
                    {holdText(
                      t,
                      timezone,
                      conflict.borrower_name,
                      conflict.held_from,
                      conflict.held_until,
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("form.cancel")}
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={!canWrite || !itemId || !reason.trim()}
            isLoading={create.isPending}
            onClick={() =>
              create.mutate(
                {
                  item_id: itemId,
                  starts_at: wallTimeToIso(startDate, startTime, timezone),
                  ends_at: wallTimeToIso(endDate, endTime, timezone),
                  reason: reason.trim(),
                },
                {
                  onSuccess: onClose,
                  onError: (failure) => {
                    const conflicts = extractApiErrorRows(failure, "conflicts");
                    setRefusal(
                      conflicts?.length
                        ? { conflicts: conflicts as BlockConflict[] }
                        : {
                            message: extractApiError(
                              failure,
                              t("errors.generic"),
                            ),
                          },
                    );
                  },
                },
              )
            }
          >
            {t("blocks.save")}
          </Button>
        </SheetActions>
      </SheetFooter>
    </Sheet>
  );
}
