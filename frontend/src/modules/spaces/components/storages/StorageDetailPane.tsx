import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import {
  Clock3,
  Edit2,
  MoveRight,
  PackagePlus,
  Plus,
  Printer,
  QrCode,
  Check,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/Badge";
import { Button, buttonVariants } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { TypedSlot } from "@/components/Slot";
import { useEnabledModulesOptional } from "@/contexts/ModulesContext";
import {
  PageActions,
  PHONE_QUERY,
  useMediaQuery,
  type PageAction,
} from "@/module-sdk";
import { recordsMovements } from "@/modules/inventory/moduleApi";
import { extractApiError } from "@/lib/errors";
import { storagesApi } from "@/lib/api/storages";
import { downloadBlob } from "@/utils/helpers";
import {
  isVirtualUsage,
  virtualUsageLabel,
} from "@/modules/shared/lib/storageUsage";
import { SendToPrinterButton } from "@/modules/shared/components/SendToPrinterButton";
import { useUpdateStorage } from "@/modules/shared/hooks/useStorageMutations";
import { useSendToPrinter } from "@/modules/shared/hooks/useSendToPrinter";
import { StoragePath } from "./StoragePath";
import { StorageContentsTab } from "./StorageContentsTab";
import { StorageProductsTab } from "./StorageProductsTab";
import { StorageSettingsTab } from "./StorageSettingsTab";
import type {
  StorageLocation,
  StorageLocationBreadcrumb,
  StorageLocationSummary,
} from "@/types";

type TabValue = "contents" | "products" | "settings" | "moves";

interface StorageDetailPaneProps {
  /** The row the lists show for this location, with its counts. */
  node: StorageLocationSummary;
  storage: StorageLocation;
  /** Root first, this location last. */
  path: StorageLocationBreadcrumb[];
  /** Whether the organization keeps module-owned places out of the lists. */
  excludeModuleContexts: boolean;
  canWriteStorage: boolean;
  canWriteItems: boolean;
  onSelect: (id: string) => void;
  onMove: (ids: string[]) => void;
  onAddInside: () => void;
  onDeleted: () => void;
  /** Runs `go`, a way off this screen, unless typed work keeps the reader. */
  onLeave: (go: () => void) => void;
  /** Opens on Products when the reader arrived from a product link. */
  initialTab?: TabValue;
}

/** A phone lists an action in a menu, with no link for the page to stop. */
function exitTo(
  path: string,
  isPhone: boolean,
  go: () => void,
): Pick<PageAction, "to" | "onSelect"> {
  return isPhone ? { onSelect: go } : { to: path };
}

/**
 * The selected location: path, name and tabs. Every level is a location (ADR-018), so
 * every level gets the same actions.
 */
export function StorageDetailPane({
  node,
  storage,
  path,
  excludeModuleContexts,
  canWriteStorage,
  canWriteItems,
  onSelect,
  onMove,
  onAddInside,
  onDeleted,
  onLeave,
  initialTab = "contents",
}: StorageDetailPaneProps) {
  const { t } = useTranslation(["locations", "common", "items", "labels"]);
  const [tab, setTab] = useState<TabValue>(initialTab);
  const [isRenaming, setIsRenaming] = useState(false);
  const [draftName, setDraftName] = useState(storage.name);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const renameMutation = useUpdateStorage();
  const navigate = useNavigate();
  const isPhone = useMediaQuery(PHONE_QUERY);
  const {
    agents: printers,
    send: sendToPrinter,
    isPending: isSending,
  } = useSendToPrinter({ storageIds: [storage.id] });
  // Where no module reads the movement ledger the tab would open blank.
  const showMoves = recordsMovements(useEnabledModulesOptional());

  useEffect(() => {
    setDraftName(storage.name);
    setIsRenaming(false);
  }, [storage.id, storage.name]);

  useEffect(() => {
    setTab(initialTab);
  }, [storage.id, initialTab]);

  // The input the pencil reveals takes the focus.
  useEffect(() => {
    if (isRenaming) renameInputRef.current?.focus();
  }, [isRenaming]);

  const isVirtual = isVirtualUsage(storage.usage);
  const isArchived = Boolean(
    (storage.settings as { archived?: boolean } | null | undefined)?.archived,
  );
  const typeName = storage.location_type?.name;

  const saveName = () => {
    const name = draftName.trim();
    if (!name || name === storage.name) {
      setDraftName(storage.name);
      setIsRenaming(false);
      return;
    }
    renameMutation.mutate(
      { id: storage.id, data: { name } },
      {
        onSuccess: () => {
          toast.success(t("locations:messages.storageUpdated"));
          setIsRenaming(false);
        },
        onError: (error: unknown) => {
          setDraftName(storage.name);
          setIsRenaming(false);
          toast.error(extractApiError(error, t("common:errors.actionFailed")));
        },
      },
    );
  };

  const handleDownloadLabel = async () => {
    try {
      const blob = await storagesApi.printLabel(storage.id);
      downloadBlob(blob, `storage_${storage.short_code || storage.name}.png`);
    } catch (error) {
      toast.error(extractApiError(error, t("labels:errorDownloading")));
    }
  };

  const canOrganize = canWriteStorage && !isVirtual;
  const canAddProduct = canWriteItems && !isArchived && !isVirtual;
  const addProductPath = `/inventory/items/add?location_id=${storage.id}`;
  const addProduct = () => onLeave(() => navigate(addProductPath));
  const actions: PageAction[] = [
    canOrganize && {
      id: "add-inside",
      label: t("locations:detail.addInside"),
      icon: <Plus size={16} />,
      onSelect: onAddInside,
    },
    canAddProduct && {
      id: "add-product",
      label: t("locations:detail.addProductHere"),
      icon: <PackagePlus size={16} />,
      ...exitTo(addProductPath, isPhone, addProduct),
    },
    // A location without a short code has no label to print.
    Boolean(storage.short_code) && {
      id: "download-label",
      label: t("labels:actions.downloadOne"),
      icon: <QrCode size={16} />,
      onSelect: () => void handleDownloadLabel(),
    },
    canOrganize && {
      id: "move",
      label: t("locations:reorg.moveTo"),
      icon: <MoveRight size={16} />,
      onSelect: () => onMove([storage.id]),
    },
  ].filter((action) => action !== false);
  // On a phone each printer is a row of this menu. While the list is loading or could
  // not be read there are none, like the button.
  const printerActions: PageAction[] =
    storage.short_code && printers
      ? printers.map((agent) => ({
          id: `print-${agent.id}`,
          ...(printers.length > 1
            ? {
                label: `${t("labels:printQueue.send")} · ${agent.name}`,
                description: agent.online
                  ? t("labels:printQueue.online")
                  : t("labels:printQueue.offline"),
              }
            : { label: t("labels:printQueue.send") }),
          icon: <Printer size={16} />,
          isLoading: isSending,
          onSelect: () => void sendToPrinter(agent),
        }))
      : [];

  return (
    <div className="min-w-0 space-y-3.5 md:space-y-5">
      <StoragePath path={path} onSelect={onSelect} onAll={() => onSelect("")} />

      <div className="flex items-start justify-between gap-3 md:flex-wrap">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {isRenaming ? (
              <div className="flex w-full max-w-md items-center gap-2">
                <Input
                  ref={renameInputRef}
                  aria-label={t("locations:detail.renameLabel")}
                  value={draftName}
                  maxLength={100}
                  onChange={(event) => setDraftName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") saveName();
                    if (event.key === "Escape") {
                      setDraftName(storage.name);
                      setIsRenaming(false);
                    }
                  }}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t("locations:detail.saveName")}
                  onClick={saveName}
                >
                  <Check size={18} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t("locations:detail.cancelRename")}
                  onClick={() => {
                    setDraftName(storage.name);
                    setIsRenaming(false);
                  }}
                >
                  <X size={18} />
                </Button>
              </div>
            ) : (
              <>
                <h2 className="min-w-0 break-words text-lg md:text-xl font-semibold text-on">
                  {storage.name}
                </h2>
                {canWriteStorage && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("locations:detail.rename")}
                    onClick={() => setIsRenaming(true)}
                  >
                    <Edit2 size={16} />
                  </Button>
                )}
                {storage.short_code && (
                  <span className="rounded border bg-surface-raised px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-tight text-on-secondary">
                    {storage.short_code}
                  </span>
                )}
                {typeName && (
                  <span className="text-sm text-on-muted">{typeName}</span>
                )}
                {isArchived && (
                  <Badge variant="secondary">
                    {t("locations:archived.badge")}
                  </Badge>
                )}
                {isVirtual && storage.usage && (
                  <Badge variant="secondary">
                    {virtualUsageLabel(t, storage.usage)}
                  </Badge>
                )}
              </>
            )}
          </div>
        </div>

        {isPhone ? (
          <PageActions actions={[...actions, ...printerActions]} />
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {actions.map(({ id, label, icon, to, onSelect }) =>
              to ? (
                <Link
                  key={id}
                  to={to}
                  className={buttonVariants({ variant: "secondary" })}
                >
                  {icon}
                  {label}
                </Link>
              ) : (
                <Button
                  key={id}
                  variant="secondary"
                  onClick={onSelect}
                  leftIcon={icon}
                >
                  {label}
                </Button>
              ),
            )}
            {storage.short_code && (
              <SendToPrinterButton
                target={{ storageIds: [storage.id] }}
                variant="secondary"
              />
            )}
          </div>
        )}
      </div>

      {isVirtual && (
        <div
          className="flex items-start gap-2 rounded-xl bg-surface-inset px-4 py-3 text-on-secondary"
          role="note"
        >
          <Clock3 size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            <p className="text-sm font-medium text-on">
              {virtualUsageLabel(t, storage.usage)}
            </p>
            <p className="text-sm">{t("locations:usage.virtualNotice")}</p>
          </div>
        </div>
      )}

      <Tabs
        defaultValue="contents"
        value={tab}
        onValueChange={(value) => setTab(value as TabValue)}
      >
        <TabsList className="w-full">
          <TabsTrigger value="contents">
            {t("locations:tabs.contents")}
          </TabsTrigger>
          <TabsTrigger value="products">
            {t("locations:tabs.products")}
          </TabsTrigger>
          <TabsTrigger value="settings">
            {t("locations:tabs.settings")}
          </TabsTrigger>
          {showMoves && (
            <TabsTrigger value="moves">{t("locations:tabs.moves")}</TabsTrigger>
          )}
        </TabsList>
        <TabsContent value="contents" className="pt-4">
          <StorageContentsTab
            parent={node}
            excludeModuleContexts={excludeModuleContexts}
            canWrite={canOrganize}
            onSelect={onSelect}
            onMove={(ids) => onMove(ids)}
            onShowProducts={() => setTab("products")}
            onAddProduct={canAddProduct ? addProduct : undefined}
          />
        </TabsContent>
        <TabsContent value="products" className="pt-4">
          <StorageProductsTab
            storage={storage}
            summary={node}
            isArchived={isArchived}
            canWriteItems={canWriteItems}
            excludeModuleContexts={excludeModuleContexts}
          />
        </TabsContent>
        <TabsContent value="settings" className="pt-4">
          <StorageSettingsTab
            storage={storage}
            summary={node}
            canWrite={canWriteStorage}
            onDeleted={onDeleted}
          />
        </TabsContent>
        <MovesPanel storage={storage} />
      </Tabs>
    </div>
  );
}

/** What moved through the location; reached only by the Moves tab. */
function MovesPanel({ storage }: { storage: StorageLocation }) {
  const { t } = useTranslation("locations");
  return (
    <TabsContent value="moves" className="pt-4">
      <TypedSlot
        name="storage_moves"
        data={{
          storageId: storage.id,
          storageTypeCode: storage.location_type?.type_code,
        }}
        fallback={
          <p className="py-6 text-center text-sm text-on-muted">
            {t("moves.empty")}
          </p>
        }
      />
    </TabsContent>
  );
}
