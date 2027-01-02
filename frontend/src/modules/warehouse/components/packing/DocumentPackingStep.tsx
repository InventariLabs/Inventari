import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useLocation } from "react-router-dom";
import { PackageCheck, Plus } from "lucide-react";
import { toast } from "sonner";
import { PHONE_QUERY } from "@/module-sdk";
import LoadingSpinner from "@/components/LoadingSpinner";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { ScannerReadyHint } from "@/components/ui/ScannerReadyHint";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useScannerInput } from "@/hooks/useScannerInput";
import {
  packingApi,
  type PackingLineOut,
  type PackingView,
} from "@/modules/warehouse/api/packing";
import { useDocumentScanSession } from "@/modules/warehouse/hooks/useDocumentScanSession";
import {
  usePacking,
  usePackingWrite,
} from "@/modules/warehouse/hooks/usePacking";
import type { ShipmentCreate } from "@/modules/warehouse/api/shipments";
import type { WarehouseDocument } from "@/modules/warehouse/types";
import { PackageCard } from "./PackageCard";
import { PACKING_HASH } from "./packingHash";
import { PackingFooter } from "./PackingFooter";
import { PackLineSheet } from "./PackLineSheet";
import { ToPackList } from "./ToPackList";

/** Goods leaving the warehouse: the types the server packs (`is_dispatch`). */
const DISPATCH_TYPES: ReadonlySet<string> = new Set([
  "OUT",
  "INTERNAL_OUT",
  "WZ",
  "RW",
]);

export const isPackedType = (type: string) => DISPATCH_TYPES.has(type);

function packingApplies(document: WarehouseDocument): boolean {
  return (
    isPackedType(document.type) &&
    document.status === "CONFIRMED" &&
    document.lines.some((line) => Number(line.done_quantity) > 0)
  );
}

/** Its packages, if it had any, are a record. */
const isShippedDispatch = (document: WarehouseDocument) =>
  isPackedType(document.type) && document.status === "COMPLETED";

function grownLine(
  before: PackingView | undefined,
  after: PackingView,
  packageId: string,
): string | null {
  const held = new Map(
    before?.packages
      .find((p) => p.id === packageId)
      ?.lines.map((ln) => [ln.document_line_id, Number(ln.quantity)]),
  );
  const grown = after.packages
    .find((p) => p.id === packageId)
    ?.lines.find(
      (ln) => Number(ln.quantity) > (held.get(ln.document_line_id) ?? 0),
    );
  return grown?.product_name ?? null;
}

const linesLeft = (view: PackingView) =>
  view.lines.filter((line) => Number(line.remaining_quantity) > 0);

interface Props {
  document: WarehouseDocument;
  onComplete: (shipment?: ShipmentCreate) => void;
  isCompletePending: boolean;
}

/**
 * The Pack step of a picked dispatch: packages filled by scan or by tap, the
 * slip and the label for each, and the completion that ships them. It waits
 * while a picking session is open, as the goods are still coming off the shelf.
 * After completion the packages stay, read-only, with their slips and labels: a
 * returned box is checked against its slip.
 */
export function DocumentPackingStep(props: Props) {
  const working = usePackingStepShown(props.document);
  const { data: session, isError } = useDocumentScanSession(props.document.id, {
    enabled: working,
  });
  // A session that could not be read may hold a skipped line, so completing is
  // not announced as the step that is due.
  const answersLeft = session ? session.skippedLines > 0 : isError;
  if (!working && !isShippedDispatch(props.document)) return null;
  return (
    <PackingStepBody {...props} working={working} answersLeft={answersLeft} />
  );
}

/**
 * Whether the Pack step stands on the document's page right now. Anything that
 * leads the reader to the step asks this, so it never leads to a step that is
 * not there.
 */
export function usePackingStepShown(
  document: WarehouseDocument | undefined,
): boolean {
  const applies = document ? packingApplies(document) : false;
  const { data: session, isPending } = useDocumentScanSession(
    document?.id ?? "",
    { enabled: applies },
  );
  const picking = session != null && session.status !== "finished";
  return applies && !isPending && !picking;
}

function subtitleText(
  t: TFunction,
  open: boolean,
  canWrite: boolean,
  isPhone: boolean,
) {
  if (!open) return t("warehouse:packing.subtitleShipped");
  return canWrite
    ? t("warehouse:packing.subtitle", {
        action: isPhone
          ? t("warehouse:packing.completeIssue")
          : t("warehouse:scanSession.complete"),
      })
    : t("warehouse:packing.subtitleReadOnly");
}

function PackActions({
  documentId,
  started,
  write,
  onPacked,
}: {
  documentId: string;
  /** A package is there already, so "all" means what is left. */
  started: boolean;
  write: ReturnType<typeof usePackingWrite>;
  onPacked: (after: PackingView) => void;
}) {
  const { t } = useTranslation("warehouse");
  const isPhone = useMediaQuery(PHONE_QUERY);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button
          // On a phone the filled button is the one in the bar.
          variant={isPhone ? "outline" : "default"}
          leftIcon={<PackageCheck size={16} />}
          isLoading={write.isPending}
          onClick={() =>
            write.mutate(() => packingApi.packAll(documentId), {
              onSuccess: onPacked,
            })
          }
        >
          {started ? t("packing.packRest") : t("packing.packAll")}
        </Button>
        <Button
          variant="outline"
          leftIcon={<Plus size={16} />}
          disabled={write.isPending}
          onClick={() =>
            write.mutate(() => packingApi.create(documentId), {
              onSuccess: onPacked,
            })
          }
        >
          {t("packing.addPackage")}
        </Button>
      </div>
      <ScannerReadyHint />
    </div>
  );
}

/** The packing as it was read: what is left to pack, and the packages. */
function PackingContents({
  documentId,
  view,
  editable,
  write,
  chosenId,
  onChoose,
}: {
  documentId: string;
  view: PackingView;
  editable: boolean;
  write: ReturnType<typeof usePackingWrite>;
  chosenId: string | null;
  onChoose: (packageId: string | null) => void;
}) {
  const { t } = useTranslation("warehouse");
  const [tapped, setTapped] = useState<PackingLineOut | null>(null);
  const { packages } = view;
  const remaining = linesLeft(view);
  // The chosen package while it stands, else the newest, which the next scan is
  // for.
  const selected =
    packages.find((p) => p.id === chosenId) ?? packages.at(-1) ?? null;

  useScannerInput(
    (code) => {
      write.mutate(
        () => packingApi.scan(documentId, selected?.id ?? null, code),
        {
          onSuccess: (after) => {
            const pkg = selected ?? after.packages.at(-1);
            if (!pkg) return;
            const product = grownLine(view, after, pkg.id);
            toast.success(
              t("packing.scanned", {
                product: product ?? code,
                code: pkg.code,
              }),
            );
          },
        },
      );
    },
    { enabled: editable && remaining.length > 0 && !tapped },
  );

  const packTapped = (quantity: number) => {
    if (!tapped) return;
    const line = tapped;
    const held = Number(
      selected?.lines.find(
        (ln) => ln.document_line_id === line.document_line_id,
      )?.quantity ?? 0,
    );
    write.mutate(
      () =>
        selected
          ? packingApi.setLine(
              documentId,
              selected.id,
              line.document_line_id,
              String(held + quantity),
            )
          : packingApi.create(documentId, {
              document_line_id: line.document_line_id,
              quantity: String(quantity),
            }),
      { onSuccess: () => setTapped(null) },
    );
  };

  return (
    <>
      {editable && remaining.length > 0 && (
        <PackActions
          documentId={documentId}
          started={packages.length > 0}
          write={write}
          onPacked={(after) => onChoose(after.packages.at(-1)?.id ?? null)}
        />
      )}

      {view.editable && (
        <ToPackList
          lines={remaining}
          packed={packages.length > 0}
          onTap={editable ? setTapped : undefined}
        />
      )}

      {packages.length > 0 && (
        <ul className="space-y-3" aria-label={t("packing.packages")}>
          {packages.map((pkg) => (
            <PackageCard
              key={`${pkg.id}-${pkg.weight_kg ?? ""}`}
              documentId={documentId}
              pkg={pkg}
              selected={pkg.id === selected?.id}
              editable={editable}
              filling={editable && remaining.length > 0}
              selectable={packages.length > 1}
              onSelect={() => onChoose(pkg.id)}
              onRemoveLine={(lineId) =>
                write.mutate(() =>
                  packingApi.setLine(documentId, pkg.id, lineId, "0"),
                )
              }
              onWeight={(weightKg) =>
                write.mutate(() =>
                  packingApi.setWeight(documentId, pkg.id, weightKg),
                )
              }
              onRemove={() =>
                write.mutate(() => packingApi.remove(documentId, pkg.id))
              }
            />
          ))}
        </ul>
      )}

      {tapped && (
        <PackLineSheet
          line={tapped}
          packageCode={selected?.code ?? null}
          isPending={write.isPending}
          onConfirm={packTapped}
          onCancel={() => setTapped(null)}
        />
      )}
    </>
  );
}

function PackingStepBody({
  document,
  onComplete,
  isCompletePending,
  working,
  answersLeft,
}: Props & { working: boolean; answersLeft: boolean }) {
  const { t } = useTranslation("warehouse");
  const canWrite = useCanWrite("warehouse");
  const reveal = useLocation().hash === PACKING_HASH;
  const isPhone = useMediaQuery(PHONE_QUERY);
  const cardRef = useRef<HTMLDivElement>(null);
  const show = () =>
    cardRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  const { data: view, error, refetch } = usePacking(document.id);
  const write = usePackingWrite(document.id);
  const [chosenId, setChosenId] = useState<string | null>(null);

  const packages = view?.packages ?? [];
  const editable = Boolean(view?.editable) && canWrite;
  // Packing is optional, so completing waits for no read of it.
  const canComplete = working && canWrite && (view?.editable ?? true);
  // A failed read stands the card up too, so the link to the step still lands.
  const loaded = view !== undefined || Boolean(error);
  useEffect(() => {
    if (!reveal || !loaded) return;
    show();
  }, [reveal, loaded]);

  if (!view && !error && !canComplete) return null;
  if (view && !view.editable && packages.length === 0) return null;

  const shown = error ? undefined : view;

  return (
    <Card ref={cardRef} className="p-4 sm:p-6 space-y-4">
      <div>
        <h2 className="text-sm md:text-lg font-semibold text-on">
          {t("packing.title")}
        </h2>
        {shown && (
          <p className="text-sm text-on-secondary mt-1">
            {subtitleText(t, shown.editable, canWrite, isPhone)}
          </p>
        )}
      </div>

      {error && (
        <InlineQueryError
          error={error}
          message={t("packing.errors.loadFailed")}
          onRetry={() => void refetch()}
        />
      )}

      {!shown && !error && <LoadingSpinner />}

      {shown && (
        <PackingContents
          documentId={document.id}
          view={shown}
          editable={editable}
          write={write}
          chosenId={chosenId}
          onChoose={setChosenId}
        />
      )}

      <PackingFooter
        document={document}
        packageCount={packages.length}
        canComplete={canComplete}
        packingLeft={shown ? linesLeft(shown).length > 0 : !error}
        onPack={show}
        answersLeft={answersLeft}
        isCompletePending={isCompletePending}
        isWritePending={write.isPending}
        onComplete={onComplete}
      />
    </Card>
  );
}
