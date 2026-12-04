import { useTranslation } from "react-i18next";
import {
  Bold,
  Italic,
  Heading2,
  List,
  ListOrdered,
  Eye,
  EyeOff,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";

interface MarkdownToolbarProps {
  mdPreview: boolean;
  onTogglePreview: () => void;
  onBold: () => void;
  onItalic: () => void;
  onHeading: () => void;
  onBulletList: () => void;
  onOrderedList: () => void;
  /** Sits directly on top of a textarea: square bottom, no bottom border. */
  attached?: boolean;
}

/**
 * The formatting buttons over a Markdown field: bold, italic, heading, the
 * two lists, and the switch between writing and the preview. While the
 * preview shows, only the switch stays — there is no text to format.
 */
export function MarkdownToolbar({
  mdPreview,
  onTogglePreview,
  onBold,
  onItalic,
  onHeading,
  onBulletList,
  onOrderedList,
  attached = false,
}: MarkdownToolbarProps) {
  const { t } = useTranslation("common");
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-0.5 border border-border bg-surface px-2 py-1",
        attached ? "rounded-t-xl border-b-0" : "rounded-lg",
      )}
    >
      {!mdPreview && (
        <>
          <Button
            type="button"
            variant="ghost"
            size="iconSm"
            onClick={onBold}
            aria-label={t("markdown.bold")}
            title={t("markdown.bold")}
            className="rounded hover:bg-surface-inset"
          >
            <Bold size={16} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="iconSm"
            onClick={onItalic}
            aria-label={t("markdown.italic")}
            title={t("markdown.italic")}
            className="rounded hover:bg-surface-inset"
          >
            <Italic size={16} />
          </Button>
          <div className="w-px h-4 bg-surface-inset mx-1" />
          <Button
            type="button"
            variant="ghost"
            size="iconSm"
            onClick={onHeading}
            aria-label={t("markdown.heading")}
            title={t("markdown.heading")}
            className="rounded hover:bg-surface-inset"
          >
            <Heading2 size={16} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="iconSm"
            onClick={onBulletList}
            aria-label={t("markdown.bulletList")}
            title={t("markdown.bulletList")}
            className="rounded hover:bg-surface-inset"
          >
            <List size={16} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="iconSm"
            onClick={onOrderedList}
            aria-label={t("markdown.orderedList")}
            title={t("markdown.orderedList")}
            className="rounded hover:bg-surface-inset"
          >
            <ListOrdered size={16} />
          </Button>
        </>
      )}
      <Button
        size="content"
        type="button"
        variant="ghost"
        onClick={onTogglePreview}
        aria-label={mdPreview ? t("markdown.edit") : t("markdown.preview")}
        className={cn(
          "ml-auto gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium",
          mdPreview
            ? "bg-primary-50 text-on font-medium"
            : "hover:bg-surface-inset",
        )}
      >
        {mdPreview ? <EyeOff size={16} /> : <Eye size={16} />}
        {mdPreview ? t("markdown.edit") : t("markdown.preview")}
      </Button>
    </div>
  );
}
