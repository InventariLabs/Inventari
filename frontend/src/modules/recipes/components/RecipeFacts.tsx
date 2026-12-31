import { useState, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Clock, Minus, Plus, X } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Checkbox } from "@/components/ui/Checkbox";
import { Input } from "@/components/ui/Input";
import { cn } from "@/lib/utils";

interface Props {
  photo: {
    /** The picture to show; null shows `emptyText` in its place. */
    url: string | null;
    emptyText: string;
    /** There is a photo to change or remove, shown or not. */
    present: boolean;
    isUploading: boolean;
    onPick: (file: File) => void;
    onRemove: () => void;
  };
  prepTime: string;
  onPrepTime: (value: string) => void;
  prepTimeError?: string;
  servings: string;
  onServings: (value: string) => void;
  servingsError?: string;
  /** Given while the servings differ from what the amounts were written for. */
  onScale?: () => void;
  tags: string[];
  onTags: (tags: string[]) => void;
  isFavorite: boolean;
  onFavorite: (isFavorite: boolean) => void;
  /** Where an imported recipe was read from. */
  source?: { url: string; converted: boolean };
  className?: string;
}

/** The recipe's photo, with the buttons that change it. */
function Photo({ url, emptyText, present, ...actions }: Props["photo"]) {
  const { t } = useTranslation("recipes");
  return (
    <div className="space-y-2">
      {url ? (
        <img
          src={url}
          alt={t("form.photo")}
          className="h-40 w-full rounded-xl border border-border object-cover lg:h-60"
        />
      ) : (
        // With no photo to tell of, a phone keeps the room for the ingredients.
        <div
          className={cn(
            "h-40 w-full items-center justify-center rounded-xl border border-dashed border-border px-4 text-center text-sm text-on-muted",
            present ? "flex" : "hidden md:flex",
          )}
        >
          {emptyText}
        </div>
      )}
      <div className="flex items-center gap-2">
        <label
          htmlFor="recipe-form-image"
          className="relative has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring inline-flex min-h-control flex-1 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface-card px-3 text-sm font-medium text-on-secondary hover:text-on"
        >
          {present ? t("form.change_photo") : t("image.upload")}
          <input
            id="recipe-form-image"
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) actions.onPick(file);
              e.target.value = "";
            }}
            disabled={actions.isUploading}
          />
        </label>
        {present && (
          <Button
            type="button"
            variant="ghostDanger"
            onClick={actions.onRemove}
          >
            {t("image.delete")}
          </Button>
        )}
      </div>
    </div>
  );
}

/** Preparation time and servings, written where the recipe page reads them. */
function TimeAndServings({
  prepTime,
  onPrepTime,
  prepTimeError,
  servings,
  onServings,
  servingsError,
  onScale,
}: Pick<
  Props,
  | "prepTime"
  | "onPrepTime"
  | "prepTimeError"
  | "servings"
  | "onServings"
  | "servingsError"
  | "onScale"
>) {
  const { t } = useTranslation("recipes");
  const count = Number(servings) || 0;
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-on-secondary">
        <div className="flex items-center gap-1.5">
          <Clock size={16} className="text-on-muted" aria-hidden="true" />
          <Input
            line
            type="number"
            min={0}
            aria-label={t("form.prep_time")}
            aria-invalid={!!prepTimeError}
            value={prepTime}
            placeholder="—"
            onChange={(e) => onPrepTime(e.target.value)}
            wrapperClassName="w-14"
            className="text-center font-semibold"
          />
          <span>{t("form.minutes_unit")}</span>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="icon"
            disabled={count <= 1}
            onClick={() => onServings(String(count - 1))}
            aria-label={t("a11y.decrease_servings")}
            title={t("a11y.decrease_servings")}
          >
            <Minus size={16} />
          </Button>
          <Input
            line
            type="number"
            min={1}
            aria-label={t("form.servings")}
            aria-invalid={!!servingsError}
            value={servings}
            onChange={(e) => onServings(e.target.value)}
            wrapperClassName="w-10"
            className="text-center font-semibold"
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => onServings(String(count + 1))}
            aria-label={t("a11y.increase_servings")}
            title={t("a11y.increase_servings")}
          >
            <Plus size={16} />
          </Button>
          <span>{t("form.servings_unit", { count })}</span>
        </div>
      </div>
      {(prepTimeError || servingsError) && (
        <p role="alert" className="text-xs text-on-danger">
          {[prepTimeError, servingsError].filter(Boolean).join(" ")}
        </p>
      )}
      {onScale && (
        <Button type="button" variant="outline" size="sm" onClick={onScale}>
          {t("form.scale_ingredients")}
        </Button>
      )}
    </div>
  );
}

/** The tags as chips, and a line that takes more, split at commas. */
function Tags({ tags, onTags }: Pick<Props, "tags" | "onTags">) {
  const { t } = useTranslation("recipes");
  const [draft, setDraft] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const writing = draft !== null;
  useEffect(() => {
    if (writing) field.current?.focus();
  }, [writing]);
  const add = () => {
    const typed = (draft ?? "")
      .split(",")
      .map((tag) => tag.trim())
      .filter((tag) => tag && !tags.includes(tag));
    if (typed.length) onTags([...tags, ...new Set(typed)]);
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {tags.map((tag) => (
        <Badge key={tag} variant="secondary" className="gap-1 text-xs">
          {tag}
          <Button
            type="button"
            variant="ghost"
            size="iconSm"
            className="hit-y text-on-muted hover:text-on-danger"
            onClick={() => onTags(tags.filter((other) => other !== tag))}
            aria-label={t("form.remove_tag", { tag })}
            title={t("form.remove_tag", { tag })}
          >
            <X size={16} />
          </Button>
        </Badge>
      ))}
      {draft === null ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-1"
          onClick={() => setDraft("")}
        >
          <Plus size={16} />
          {t("form.add_tag")}
        </Button>
      ) : (
        <Input
          ref={field}
          line
          aria-label={t("form.tags")}
          value={draft}
          placeholder={t("form.tags_placeholder")}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            add();
            setDraft(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              // Enter takes the tag; it does not save the recipe.
              e.preventDefault();
              add();
              setDraft("");
            } else if (e.key === "Escape") {
              setDraft(null);
            }
          }}
          wrapperClassName="min-w-40 flex-1"
        />
      )}
    </div>
  );
}

/** Where an imported recipe came from, and what became of its amounts. */
function Source({ url, converted }: NonNullable<Props["source"]>) {
  const { t } = useTranslation("recipes");
  return (
    <Card className="space-y-1 p-4 shadow-none">
      <p className="text-sm font-semibold text-on">{t("form.source_title")}</p>
      <p className="break-all text-xs text-on-muted">
        {url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "")}
      </p>
      {converted && (
        <p className="text-xs text-on-muted">{t("form.source_note")}</p>
      )}
    </Card>
  );
}

/** What stands beside the recipe page: the photo and the facts. */
export function RecipeFacts({
  photo,
  tags,
  onTags,
  isFavorite,
  onFavorite,
  source,
  className,
  ...times
}: Props) {
  const { t } = useTranslation("recipes");
  return (
    <div className={cn("space-y-4", className)}>
      <Photo {...photo} />
      <TimeAndServings {...times} />
      <Tags tags={tags} onTags={onTags} />
      <Checkbox
        checked={isFavorite}
        onChange={(e) => onFavorite(e.target.checked)}
        label={t("form.is_favorite")}
      />
      {source && <Source {...source} />}
    </div>
  );
}
