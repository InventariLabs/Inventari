import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Trash2, Wrench } from "lucide-react";

import {
  ActionMenu,
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  NativeSelect,
  PHONE_QUERY,
  PhoneList,
  PhoneListRow,
  PhoneListTop,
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
  useMediaQuery,
  useModulePageHeader,
  useOrganizationTimezone,
  PageActions,
} from "@/module-sdk";

import type { AssetOption, Block } from "../api/rentals";
import { ChoicesFailed } from "../components/ChoicesFailed";
import { DateTimeField } from "../components/DateTimeField";
import {
  useBlocks,
  useCreateBlock,
  useDeleteBlock,
  useRentalAssets,
} from "../hooks/useRentals";
import { addDays, isoToWall, wallTimeToIso } from "../lib/datetime";
import { holdText } from "../lib/hold";
import { useUnitNames } from "../hooks/useUnitNames";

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
  const isPhone = useMediaQuery(PHONE_QUERY);
  const units = useUnitNames();
  const assets = useRentalAssets("");
  const blocks = useBlocks({ limit: 100 });
  const deleteBlock = useDeleteBlock();
  const [open, setOpen] = useState(false);
  const [toDelete, setToDelete] = useState<{
    id: string;
    name: string;
  } | null>(null);

  useEffect(() => {
    setHeader({
      title: t("title"),
      actions: canWrite ? (
        <PageActions
          size="default"
          actions={[
            {
              id: "new",
              label: t("blocks.newBlock"),
              icon: <Plus size={16} aria-hidden="true" />,
              role: "create",
              variant: "primary",
              onSelect: () => setOpen(true),
            },
          ]}
        />
      ) : undefined,
    });
  }, [setHeader, t, canWrite]);

  const nameOf = (block: Block) =>
    units.label(block.item_id, {
      name: block.item_name,
      serial_number: block.item_serial_number,
    });
  const datesOf = (block: Block) =>
    `${formatDateInZone(block.starts_at, timezone)} – ${formatDateInZone(block.ends_at, timezone)}`;

  return (
    <div className="flex flex-col gap-2 md:gap-5">
      <ReadOnlyNotice module="rentals" />
      {assets.isError ? <ChoicesFailed choices={[assets]} /> : null}
      {isPhone ? (
        <QueryResult query={blocks}>
          {(page) =>
            page.items.length === 0 ? (
              <EmptyState
                variant="compact"
                icon={Wrench}
                title={t("blocks.empty")}
                description={t("blocks.emptyHint")}
              />
            ) : (
              <>
                <PhoneListTop
                  summary={t("blocks.count", { count: page.total })}
                />
                <PhoneList>
                  {page.items.map((block) => (
                    <BlockPhoneRow
                      key={block.id}
                      block={block}
                      name={nameOf(block)}
                      dates={datesOf(block)}
                      onDelete={canWrite ? setToDelete : undefined}
                    />
                  ))}
                </PhoneList>
              </>
            )
          }
        </QueryResult>
      ) : (
        <section className="overflow-hidden rounded-xl border border-border bg-surface-card">
          <h2 className="border-b border-border px-4 py-3.5 text-sm md:text-base font-semibold">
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
                page.items.map((block) => {
                  const name = nameOf(block);
                  return (
                    <div
                      key={block.id}
                      className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3.5 last:border-b-0"
                    >
                      <div className="min-w-0 flex-1 basis-56">
                        <span className="block text-sm font-semibold">
                          {name}
                        </span>
                        <span className="block text-sm text-on-muted">
                          {block.reason}
                        </span>
                      </div>
                      <span className="text-sm text-on-secondary">
                        {datesOf(block)}
                      </span>
                      <span className="rounded-full bg-surface-raised px-2.5 py-1 text-xs font-medium text-on-secondary">
                        {t(SOURCE_KEYS[block.source])}
                      </span>
                      {canWrite ? (
                        <Button
                          type="button"
                          variant="ghostDanger"
                          size="icon"
                          aria-label={t("blocks.deleteNamed", { name })}
                          onClick={() => setToDelete({ id: block.id, name })}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      ) : null}
                    </div>
                  );
                })
              )
            }
          </QueryResult>
        </section>
      )}

      {/* Mounted per opening, so the fields start empty each time. */}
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

/** One service block in a phone's list. */
function BlockPhoneRow({
  block,
  name,
  dates,
  onDelete,
}: {
  block: Block;
  name: string;
  dates: string;
  onDelete?: (block: { id: string; name: string }) => void;
}) {
  const { t } = useTranslation(["rentals", "common"]);
  return (
    <PhoneListRow
      title={name}
      action={
        onDelete ? (
          <ActionMenu
            label={t("common:a11y.actionsNamed", { name })}
            actions={[
              {
                id: "delete",
                label: t("blocks.delete"),
                icon: <Trash2 size={16} />,
                destructive: true,
                onSelect: () => onDelete({ id: block.id, name }),
              },
            ]}
          />
        ) : undefined
      }
    >
      <div className="mt-0.5 text-xs text-on-muted">
        <p className="break-words">{block.reason}</p>
        <p>
          {dates}
          {" · "}
          {t(SOURCE_KEYS[block.source])}
        </p>
      </div>
    </PhoneListRow>
  );
}

function BlockSheet({
  onClose,
  assets,
  timezone,
  canWrite,
}: {
  onClose: () => void;
  assets: AssetOption[];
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
  const startsAt = wallTimeToIso(startDate, startTime, timezone);
  const endsAt = wallTimeToIso(endDate, endTime, timezone);
  const units = useUnitNames();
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
                {units.label(asset.id, asset)}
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
              required
            />
            <DateTimeField
              id="block-end"
              label={t("blocks.until")}
              date={endDate}
              time={endTime}
              onDateChange={setEndDate}
              onTimeChange={setEndTime}
              required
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
            disabled={
              !canWrite || !itemId || !reason.trim() || !startsAt || !endsAt
            }
            isLoading={create.isPending}
            onClick={() =>
              create.mutate(
                {
                  item_id: itemId,
                  starts_at: startsAt,
                  ends_at: endsAt,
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
