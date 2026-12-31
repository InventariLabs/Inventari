import { lazy } from "react";
import { Printer } from "lucide-react";
import { moduleRegistry, slotComponent } from "@/lib/moduleRegistry";

const LabelScanPage = lazy(() => import("./pages/LabelScanPage"));
const ItemLabelAttachSlot = lazy(
  () => import("./components/ItemLabelAttachSlot"),
);
const ProductLabelPrintSlot = lazy(
  () => import("./components/ProductLabelPrintSlot"),
);
const ProductLabelSheetHost = lazy(
  () => import("./components/ProductLabelSheetHost"),
);

// A printed QR opens `/s/<code>` (see the backend's scan_links). The flat
// /labels/scan/:code route stays because stickers already on shelves carry that
// address.
moduleRegistry.register({
  name: "printing",
  launcher: {
    displayName: "",
    icon: Printer,
    color: "bg-module-indigo",
    hidden: true,
  },
  // The label's screen answers a refusal itself, with a way back for a reader who came
  // from a camera.
  readPermission: [],
  routes: [{ path: "/labels/scan/:code", component: LabelScanPage }],
  slots: [
    {
      slot: "item_detail_extra",
      component: slotComponent(ItemLabelAttachSlot),
    },
    {
      slot: "item_detail_extra",
      component: slotComponent(ProductLabelPrintSlot),
    },
    // The sheet the bulk action opens. The shell's notice strip is the one slot mounted
    // on every page; the host draws nothing until a selection asks for labels.
    {
      slot: "global_notifications",
      component: slotComponent(ProductLabelSheetHost),
    },
  ],
  bulkActions: [
    {
      id: "print-product-labels",
      labelKey: "labels:productLabel.bulkAction",
      icon: Printer,
      // Imported on use: module registration runs on the start path, and the request
      // store loads with the sheet's host.
      handler: async (itemIds: string[]) => {
        const { useProductLabelRequest } =
          await import("./hooks/useProductLabelRequest");
        useProductLabelRequest.getState().open(itemIds);
      },
    },
  ],
});
