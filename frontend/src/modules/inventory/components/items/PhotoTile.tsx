import { Camera } from "lucide-react";
import { useTranslation } from "react-i18next";

/**
 * The photo tile: a label that takes a file where the reader may change the
 * product, a plain frame showing the picture where they may not.
 */
export function PhotoTile({
  preview,
  readOnly,
  onPreview,
  onImageSelect,
  caption,
}: {
  preview: string | null;
  readOnly: boolean;
  onPreview: (url: string | null) => void;
  onImageSelect?: (file: File) => void | Promise<void>;
  /** A word under the camera while there is no picture. */
  caption?: string;
}) {
  const { t } = useTranslation(["items", "common"]);
  const photo = preview ? (
    <img
      src={preview}
      // `contain` on a phone, where the box is a wide strip.
      className="w-full h-full object-contain sm:object-cover"
      alt={t("common:a11y.imagePreview")}
      loading="lazy"
    />
  ) : (
    <>
      <Camera size={22} className="text-on-muted" />
      {caption && (
        <span className="mt-1 text-xs text-on-secondary">{caption}</span>
      )}
    </>
  );
  if (readOnly) {
    return (
      <div className="w-full h-16 sm:w-24 sm:h-24 rounded-xl border border-border bg-surface flex flex-col items-center justify-center overflow-hidden shrink-0">
        {photo}
      </div>
    );
  }
  return (
    <label className="relative has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring w-full h-16 sm:w-24 sm:h-24 rounded-xl border border-dashed border-border bg-surface flex flex-col items-center justify-center cursor-pointer hover:bg-primary-50 hover:border-primary-300 transition-all overflow-hidden shrink-0">
      {photo}
      <input
        type="file"
        className="sr-only"
        accept="image/*"
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Emptied so that picking this file again, after a refusal
          // say, is a change the browser reports.
          e.target.value = "";
          if (file) {
            // The local preview bridges the wait for an upload;
            // once the handler's promise settles it must not land
            // over whatever the handler put on show.
            let settled = false;
            const reader = new FileReader();
            reader.onloadend = () => {
              if (!settled) onPreview(reader.result as string);
            };
            reader.readAsDataURL(file);
            void onImageSelect?.(file)?.finally(() => {
              settled = true;
            });
          }
        }}
      />
    </label>
  );
}
