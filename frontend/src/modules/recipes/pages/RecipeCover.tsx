import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Camera, Loader2, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { AddRow } from "@/module-sdk";
import type { Recipe } from "@/modules/recipes/types/core";

interface RecipeCoverProps {
  recipe: Recipe;
  canWrite: boolean;
  uploading: boolean;
  deleting: boolean;
  onUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onDelete: () => void;
  /** On a phone a recipe without a photo offers one in a row. */
  asRow?: boolean;
}

/** The recipe's photo, or the way to add one. */
export function RecipeCover({
  recipe,
  canWrite,
  uploading,
  deleting,
  onUpload,
  onDelete,
  asRow = false,
}: RecipeCoverProps) {
  const { t } = useTranslation(["recipes", "common"]);
  const imageInputRef = useRef<HTMLInputElement>(null);
  // A cover that will not load leaves a frame with nothing in it and no
  // reason given. Covers are the app's own files now, so this is rare — but
  // a file can still be missing, and an empty frame explains nothing.
  const [coverBroken, setCoverBroken] = useState(false);
  useEffect(() => setCoverBroken(false), [recipe.image_url]);
  const hasCover = Boolean(recipe.image_url) && !coverBroken;

  return (
    <div className="relative">
      {hasCover ? (
        <img
          src={recipe.image_url ?? ""}
          alt={recipe.name}
          loading="lazy"
          onError={() => setCoverBroken(true)}
          // A photo's shape, not a strip. A fixed 176px band on a wide card
          // is nearer 3:1 than anything a camera produces, so every cover
          // was shown as a slice through its middle — which is how one
          // picture came to look like two side by side.
          className="w-full aspect-[16/9] max-h-72 object-cover"
        />
      ) : (
        <div className="w-full">
          {coverBroken && (
            <p className="flex items-center justify-center gap-1.5 px-3 pt-3 text-xs text-on-muted">
              <AlertTriangle size={12} className="shrink-0" />
              {t("recipes:image.unavailable")}
            </p>
          )}
          {canWrite && asRow && (
            <AddRow
              label={t("recipes:image.upload")}
              onClick={() => imageInputRef.current?.click()}
              disabled={uploading}
              testId="recipe-add-photo"
            />
          )}
          {canWrite && !asRow && (
            <Button
              size="content"
              type="button"
              variant="secondary"
              onClick={() => imageInputRef.current?.click()}
              disabled={uploading}
              className="w-full h-24 bg-surface-inset/60 hover:bg-surface-inset text-on-secondary hover:text-on text-sm font-medium"
            >
              {uploading ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <Camera size={16} />
              )}
              {t("recipes:image.upload")}
            </Button>
          )}
        </div>
      )}
      {hasCover && canWrite && (
        <div className="absolute top-2 right-2 flex gap-1">
          <Button
            size="icon"
            variant="ghost"
            onClick={() => imageInputRef.current?.click()}
            disabled={uploading}
            className="bg-surface-card/80 backdrop-blur-sm"
            title={t("recipes:image.upload")}
            aria-label={t("recipes:image.upload")}
          >
            {uploading ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Camera size={16} />
            )}
          </Button>
          <Button
            size="icon"
            variant="ghostDanger"
            onClick={onDelete}
            disabled={deleting}
            className="bg-surface-card/80 backdrop-blur-sm"
            title={t("recipes:image.delete")}
            aria-label={t("recipes:image.delete")}
          >
            {deleting ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Trash2 size={16} />
            )}
          </Button>
        </div>
      )}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={onUpload}
      />
    </div>
  );
}
