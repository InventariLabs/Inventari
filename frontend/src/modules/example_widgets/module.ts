import { lazy } from "react";
import i18n from "i18next";
import { toast } from "sonner";
import { ClipboardCopy, Shapes } from "lucide-react";
import { copyTextOrExplain, moduleRegistry } from "@/module-sdk";

const WidgetsPage = lazy(() => import("./pages/WidgetsPage"));

moduleRegistry.register({
  name: "example_widgets",
  readPermission: ["example_widgets:read"],
  routes: [{ path: "/widgets", component: WidgetsPage }],
  // The launcher lists only modules that declare a tile; without one a module is
  // reachable only by its address.
  launcher: {
    displayName: "modules:modules.example_widgets.name",
    description: "modules:modules.example_widgets.description",
    icon: Shapes,
    color: "bg-module-blue",
    category: "business",
    order: 90,
  },
  moduleNav: {
    basePath: "/widgets",
    items: [
      {
        path: "/widgets",
        icon: Shapes,
        labelKey: "example_widgets:navigation.widgets",
      },
    ],
  },
  // Reference implementation of `bulkActions`, the one to copy. ItemsBulkActionBar
  // shows the action on selected inventory items while the module is enabled.
  //
  // The handler gets identifiers and nothing else, so the action copies them and says
  // so. It shares neither name nor icon with the screen's own Export, which gives a
  // different result.
  bulkActions: [
    {
      id: "copy-selected-ids",
      labelKey: "example_widgets:actions.copyIds",
      icon: ClipboardCopy,
      handler: async (itemIds: string[]) => {
        const copied = await copyTextOrExplain(
          itemIds.join("\n"),
          i18n.t("common:copy.failed"),
        );
        if (copied) {
          toast.success(i18n.t("example_widgets:messages.idsCopied"));
        }
      },
    },
  ],
  // Reference implementation of `validationRules`; a rule that returns a message blocks
  // the save. An item named only with digits is almost always a mis-scan in the name
  // field.
  //
  // The message must point at a place that exists: the form has no barcode field.
  validationRules: [
    {
      form: "item_create",
      field: "name",
      validator: (value) =>
        typeof value === "string" && /^\d+$/.test(value.trim())
          ? i18n.t("example_widgets:validation.nameLooksLikeBarcode")
          : null,
    },
  ],
});
