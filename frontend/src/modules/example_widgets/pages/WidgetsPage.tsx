import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link2, Plus, Trash2 } from "lucide-react";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Input,
  NativeSelect,
  PublicLinkCard,
  QueryResult,
  ReadOnlyNotice,
  Sheet,
  SheetBody,
  SheetHeader,
  cn,
  makeTDynamic,
  useCanWrite,
  useHasPermission,
  useModulePageHeader,
} from "@/module-sdk";
import {
  useWidgets,
  useCreateWidget,
  useUpdateWidget,
  useDeleteWidget,
  useSetWidgetPicture,
} from "../hooks/useWidgets";
import { WIDGET_COLORS, type Widget, type WidgetColor } from "../hooks/types";

/**
 * The swatch fill per colour, as static literals: Tailwind generates only the classes
 * it sees in the source, so one assembled at runtime (`bg-${color}-500`) is never
 * emitted.
 *
 * ui-pattern: palette-identity — the swatch shows a named color the user picked as
 * their widget's identity, not a status, so the success token would be wrong here even
 * though green matches it.
 */
const SWATCH: Record<WidgetColor, string> = {
  blue: "bg-blue-500",
  green: "bg-green-500",
  amber: "bg-amber-500",
  red: "bg-red-500",
  violet: "bg-violet-500",
  slate: "bg-slate-500",
};

function isWidgetColor(value: string): value is WidgetColor {
  return (WIDGET_COLORS as readonly string[]).includes(value);
}

export default function WidgetsPage() {
  const { t } = useTranslation("example_widgets");
  const tDyn = makeTDynamic(t);
  const { setHeader } = useModulePageHeader();
  /**
   * Ask once, at the top, and put every write on the screen behind the answer. The API
   * refuses the rest either way, but only after the reader has filled the form in.
   */
  const canWrite = useCanWrite("example_widgets");
  const canRead = useHasPermission("example_widgets:read");
  const widgets = useWidgets();
  const createWidget = useCreateWidget();
  const updateWidget = useUpdateWidget();
  const deleteWidget = useDeleteWidget();

  useEffect(() => {
    setHeader({
      title: t("page.title"),
      subtitle: t("page.description"),
    });
    return () => setHeader({});
  }, [t, setHeader]);

  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState<WidgetColor>("blue");
  const [linked, setLinked] = useState<Widget | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Widget | null>(null);

  const handleCreate = () => {
    if (!newName.trim()) return;
    createWidget.mutate(
      { name: newName.trim(), color: newColor },
      {
        onSuccess: () => {
          setNewName("");
          setNewColor("blue");
        },
      },
    );
  };

  return (
    <div className="space-y-4 md:space-y-6">
      {/* Says why the screen has no buttons; without it the page reads as broken. */}
      <ReadOnlyNotice module="example_widgets" />

      {/* Create form */}
      {canWrite && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">{t("actions.add")}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex-1">
                {/* `label` on the control, not a `<label>` above it: the component
                    owns the id both sides need to agree on. */}
                <Input
                  label={t("fields.name")}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder={t("fields.name")}
                  onKeyDown={(e) => e.key === "Enter" && handleCreate()}
                />
              </div>
              <div className="flex items-end gap-2 sm:w-44">
                {/* A closed set of values gets a closed control, not a free-text
                    field. */}
                <NativeSelect
                  label={t("fields.color")}
                  wrapperClassName="flex-1"
                  value={newColor}
                  onChange={(e) => setNewColor(e.target.value as WidgetColor)}
                >
                  {WIDGET_COLORS.map((color) => (
                    <option key={color} value={color}>
                      {tDyn(`colors.${color}`)}
                    </option>
                  ))}
                </NativeSelect>
                <span
                  aria-hidden="true"
                  className={cn(
                    "mb-0.5 h-6 w-6 shrink-0 rounded-full border border-border",
                    SWATCH[newColor],
                  )}
                />
              </div>
              <Button onClick={handleCreate} disabled={!newName.trim()}>
                <Plus className="h-4 w-4 mr-1" />
                {t("actions.add")}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* QueryResult carries the spinner and the retry. Without the read permission
          the notice above has already said why there is no list. */}
      {canRead && (
        <QueryResult query={widgets}>
          {({ items }) =>
            items.length === 0 ? (
              <p className="text-on-muted text-center py-8">
                {t("messages.empty")}
              </p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {items.map((widget) => (
                  <WidgetCard
                    key={widget.id}
                    widget={widget}
                    canWrite={canWrite}
                    onUpdate={(patch) =>
                      updateWidget.mutate({ id: widget.id, data: patch })
                    }
                    onDelete={() => setPendingDelete(widget)}
                    onPublicLink={() => setLinked(widget)}
                  />
                ))}
              </div>
            )
          }
        </QueryResult>
      )}

      {linked && (
        <Sheet
          open
          onClose={() => setLinked(null)}
          maxWidth="lg"
          aria-label={t("actions.publicLink", { name: linked.name })}
        >
          <SheetHeader title={linked.name} onClose={() => setLinked(null)} />
          <SheetBody className="space-y-4 p-5">
            {canWrite && <PictureField widgetId={linked.id} />}
            <PublicLinkCard
              endpoint={`/example-widgets/${linked.id}/public-link`}
              canWrite={canWrite}
            />
          </SheetBody>
        </Sheet>
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        variant="danger"
        title={t("messages.confirmDeleteTitle")}
        message={t("messages.confirmDelete", {
          name: pendingDelete?.name ?? "",
        })}
        confirmLabel={t("actions.delete")}
        onConfirm={() => {
          if (pendingDelete) deleteWidget.mutate(pendingDelete.id);
          setPendingDelete(null);
        }}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}

/** Picks the picture the widget's public page shows. */
function PictureField({ widgetId }: { widgetId: string }) {
  const { t } = useTranslation("example_widgets");
  const setPicture = useSetWidgetPicture();
  return (
    <div className="flex flex-col gap-1">
      <Input
        type="file"
        label={t("fields.picture")}
        accept="image/jpeg,image/png,image/webp"
        disabled={setPicture.isPending}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) setPicture.mutate({ id: widgetId, file });
        }}
      />
      {setPicture.isSuccess && (
        <p role="status" className="m-0 text-sm text-on-secondary">
          {t("messages.pictureSaved")}
        </p>
      )}
    </div>
  );
}

function WidgetCard({
  widget,
  canWrite,
  onUpdate,
  onDelete,
  onPublicLink,
}: {
  widget: Widget;
  canWrite: boolean;
  onUpdate: (data: { quantity: number }) => void;
  onDelete: () => void;
  onPublicLink: () => void;
}) {
  const { t } = useTranslation("example_widgets");
  const tDyn = makeTDynamic(t);
  const known = isWidgetColor(widget.color);

  return (
    <Card className="min-w-0">
      <CardContent className="pt-4">
        <div className="flex items-start justify-between gap-2">
          <div className="row-name">
            <h3 className="row-name font-semibold">{widget.name}</h3>
            <p className="text-sm text-on-muted">
              {t("fields.color")}:{" "}
              {known ? tDyn(`colors.${widget.color}`) : widget.color}
            </p>
          </div>
          <div
            aria-hidden="true"
            className={cn(
              // shrink-0: a flex child gives up its width before the text does, so a
              // long name would flatten the dot beside it.
              "h-6 w-6 shrink-0 rounded-full border border-border",
              known ? SWATCH[widget.color as WidgetColor] : "bg-surface-inset",
            )}
          />
        </div>
        <div className="mt-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-sm">{t("fields.quantity")}:</span>
            {/* Changing a quantity is a write like any other, so the steppers and
                the delete all go. */}
            {canWrite && (
              <Button
                variant="outline"
                size="sm"
                aria-label={t("actions.decrease")}
                onClick={() =>
                  onUpdate({ quantity: Math.max(0, widget.quantity - 1) })
                }
              >
                -
              </Button>
            )}
            <span className="font-mono w-8 text-center">{widget.quantity}</span>
            {canWrite && (
              <Button
                variant="outline"
                size="sm"
                aria-label={t("actions.increase")}
                onClick={() => onUpdate({ quantity: widget.quantity + 1 })}
              >
                +
              </Button>
            )}
          </div>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              aria-label={t("actions.publicLink", { name: widget.name })}
              title={t("actions.publicLink", { name: widget.name })}
              onClick={onPublicLink}
            >
              <Link2 className="h-4 w-4" />
            </Button>
            {canWrite && (
              <Button
                variant="ghostDanger"
                size="sm"
                aria-label={t("actions.delete")}
                onClick={onDelete}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
