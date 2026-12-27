import { useLocationsById } from "@/module-sdk";
import { useRecordPlaceName } from "@/modules/inventory/components/items/useRecordPlaceName";
import { emptiedFromId } from "@/modules/inventory/lib/emptiedFrom";
import { useUoms } from "@/modules/shared/hooks/useUoms";
import type { ScannedTemplate } from "@/types";

import { AddPack } from "./AddPack";

/** The form that adds more, opened on the product whose barcode was scanned. */
export function ScannedPack({
  product,
  expiry,
  scanningPlaceId,
  onClose,
  onAdded,
}: {
  product: ScannedTemplate;
  /** The date the scanned code states. */
  expiry?: string | null;
  /** The place chosen for everything scanned now, or "". */
  scanningPlaceId: string;
  onClose: () => void;
  onAdded: () => void;
}) {
  const { data: categories, isLoading: unitsLoading } = useUoms();
  const units =
    categories?.find((c) => c.uoms?.some(({ id }) => id === product.uom_id))
      ?.uoms ?? [];
  // A product used up stands nowhere, so its next pack goes where the last was.
  const placeId =
    scanningPlaceId ||
    product.location_id ||
    emptiedFromId({ metadata: product.metadata ?? {} });
  const places = useLocationsById([placeId]);
  const placeName = useRecordPlaceName([...places.byId.values()]);
  const place = places.byId.get(placeId ?? "");
  const archived = place?.settings?.archived === true;

  // The form reads what it opens on once, so it waits for the unit and place.
  if (unitsLoading || places.isLoading) return null;
  return (
    <AddPack
      product={{
        ...product,
        template_id: product.id,
        // The scan names the unit in use, not the card's own, so the one the
        // reader saw on the form is sent as chosen.
        template: { shelf_life_days: product.shelf_life_days },
      }}
      goesTo={place && !archived ? place.id : ""}
      expiry={expiry ?? ""}
      units={units}
      placeName={(id) => placeName(id)}
      onClose={onClose}
      onAdded={onAdded}
    />
  );
}
