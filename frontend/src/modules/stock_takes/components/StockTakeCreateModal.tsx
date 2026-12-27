import { useEffect, useState } from "react";
import { AlertCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { extractApiError } from "@/lib/errors";
import { useNavigate } from "react-router-dom";
import { useCreateStockTake } from "@/modules/stock_takes/hooks/useStockTakes";
import { useLocationOffer } from "@/module-sdk";
import { LocationCombobox } from "@/module-sdk";
import { StorageRequired } from "@/modules/shared/components/StorageRequired";
import { QueryError } from "@/components/ui/QueryResult";
import type { StockTakeCreate } from "@/modules/stock_takes/types/stock-takes";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Checkbox } from "@/components/ui/Checkbox";
import {
  Sheet,
  SheetActions,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";

interface StockTakeCreateModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** The location the form opens with, when the reader came from one. */
  initialStorageId?: string;
}

export default function StockTakeCreateModal({
  isOpen,
  onClose,
  initialStorageId,
}: StockTakeCreateModalProps) {
  const { t } = useTranslation("stock_takes");
  const [formData, setFormData] = useState<StockTakeCreate>({
    location_id: initialStorageId ?? "",
    name: "",
    blind_mode: false,
    tolerance_percent: undefined,
    require_full_count: true,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});

  const navigate = useNavigate();
  // Module-owned places are left out whatever the module-data policy says:
  // counting them is the module's job. No keepId: a new count has no location.
  const {
    total: storageCount,
    first: storages,
    isError: isStoragesError,
    error: storagesError,
    refetch: refetchStorages,
  } = useLocationOffer({ purpose: "stock" });
  const createMutation = useCreateStockTake();

  // The only offerable location is preselected, without overriding one already
  // chosen.
  useEffect(() => {
    if (!isOpen || formData.location_id) return;
    if (storageCount !== 1) return;
    setFormData((prev) => ({ ...prev, location_id: storages[0].id }));
  }, [isOpen, formData.location_id, storageCount, storages]);

  const validateForm = () => {
    const newErrors: Record<string, string> = {};
    if (!formData.location_id)
      newErrors.location_id = t("validation.storageRequired");
    if (!formData.name.trim())
      newErrors.name = t("common:validation.nameRequired");
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (validateForm()) {
      createMutation.mutate(formData, {
        onSuccess: (newStockTake) => {
          onClose();
          setFormData({
            location_id: "",
            name: "",
            blind_mode: false,
            tolerance_percent: undefined,
            require_full_count: true,
          });
          navigate(`/inventory/stock-takes/${newStockTake.id}/counting`);
        },
        onError: (error: unknown) => {
          setErrors({
            submit: extractApiError(error, t("errors.createFailed")),
          });
        },
      });
    }
  };

  if (!isOpen) return null;

  return (
    <Sheet
      open={isOpen}
      onClose={onClose}
      maxWidth="xl"
      aria-label={t("modal.title")}
    >
      <SheetHeader title={t("modal.title")} onClose={onClose} />

      <div className="overflow-y-auto p-5 flex-1">
        <form
          id="stock-take-create-form"
          onSubmit={handleSubmit}
          // validateForm answers name and location together; the browser bubble would
          // cover only the name.
          noValidate
          className="space-y-4"
        >
          {errors.submit && (
            <div className="flex items-center gap-2 p-3 bg-red-50 text-on-danger dark:bg-red-500/10 rounded-lg">
              <AlertCircle size={20} />
              <span>{errors.submit}</span>
            </div>
          )}

          {isStoragesError ? (
            // A failed read is not "no storages"; the guard below misses it (`storages` is
            // undefined).
            <QueryError
              error={storagesError}
              onRetry={() => refetchStorages()}
            />
          ) : storageCount === 0 ? (
            // A required select with no options is a dead end. `purpose="stock"`: module
            // places are left out on purpose, so no settings advice.
            <StorageRequired purpose="stock" />
          ) : (
            <div>
              {/* A count covers the location and its descendants, so every location
              is countable (ADR-018). */}
              <LocationCombobox
                focusOnMount
                label={t("modal.storageLabel")}
                required
                scope={{ purpose: "stock" }}
                value={formData.location_id}
                onChange={(id) => setFormData({ ...formData, location_id: id })}
                placeholder={t("modal.storagePlaceholder")}
                title={t("modal.storageLabel")}
                error={errors.location_id}
              />
            </div>
          )}

          <div>
            <Input
              label={t("modal.nameLabel")}
              required
              type="text"
              value={formData.name}
              onChange={(e) =>
                setFormData({ ...formData, name: e.target.value })
              }
              placeholder={t("modal.namePlaceholder")}
              error={errors.name}
            />
          </div>

          {/* Label after box in one column, so they line up. */}
          <div className="space-y-1 md:space-y-3">
            <Checkbox
              label={t("modal.blindMode")}
              checked={formData.blind_mode || false}
              onChange={(e) =>
                setFormData({ ...formData, blind_mode: e.target.checked })
              }
            />
            <Checkbox
              label={t("modal.requireFullCount")}
              checked={formData.require_full_count ?? true}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  require_full_count: e.target.checked,
                })
              }
            />
          </div>
          <div>
            <Input
              label={t("modal.toleranceLabel")}
              type="number"
              value={formData.tolerance_percent ?? ""}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  tolerance_percent: e.target.value
                    ? Number(e.target.value)
                    : undefined,
                })
              }
              min="0"
              max="100"
              step="0.1"
              placeholder={t("modal.tolerancePlaceholder")}
            />
          </div>
        </form>
      </div>

      {/* actions live outside the scroll area, so they stay in reach at any window height. */}
      <SheetFooter>
        <SheetActions>
          <Button variant="outline" onClick={onClose}>
            {t("modal.cancel")}
          </Button>
          <Button
            type="submit"
            form="stock-take-create-form"
            disabled={createMutation.isPending}
          >
            {createMutation.isPending ? t("modal.creating") : t("modal.create")}
          </Button>
        </SheetActions>
      </SheetFooter>
    </Sheet>
  );
}
