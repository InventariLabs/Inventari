import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Camera, File, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { QueryFailure } from "@/components/ui/QueryResult";
import { useCanWrite } from "@/hooks/useCanWrite";
import { extractApiError } from "@/lib/errors";
import { formatBytes } from "@/utils/formatters";
import { ATTACHMENT_FILE_ACCEPT, AttachmentLink } from "@/module-sdk";
import { useRunAttachments } from "@/modules/maker/hooks/useBatches";
import { ownHref } from "@/modules/maker/lib/ownHref";
import type { ProductionAttachment } from "@/modules/maker/types/maker";

/**
 * The photos and files filed under a run, with the limits a product's
 * attachments have. The frame that shows them places the list, and its own
 * button calls `pick`.
 */
export function useRunFiles(orderId: string) {
  const { t } = useTranslation("maker");
  const canWrite = useCanWrite("maker");
  const { list, upload, remove } = useRunAttachments(orderId);
  const fileInput = useRef<HTMLInputElement>(null);
  const [doomed, setDoomed] = useState<ProductionAttachment | null>(null);
  const files = list.data ?? [];

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (fileInput.current) fileInput.current.value = "";
    if (!file) return;
    try {
      await upload.mutateAsync(file);
      toast.success(t("attachments.uploaded"));
    } catch (error) {
      toast.error(extractApiError(error, t("attachments.uploadFailed")));
    }
  }

  async function onDelete(attachment: ProductionAttachment) {
    try {
      await remove.mutateAsync(attachment.id);
      toast.success(t("attachments.deleted"));
    } catch (error) {
      toast.error(extractApiError(error, t("attachments.deleteFailed")));
    }
  }

  const rows = (
    <ul className="space-y-2">
      {files.map((file) => {
        const href = ownHref(file.url);
        const icon = file.content_type.startsWith("image/") ? (
          <Camera size={16} className="text-on-muted" />
        ) : (
          <File size={16} className="text-on-muted" />
        );
        return (
          <li key={file.id} className="flex items-center gap-3 p-2 rounded-lg">
            {icon}
            <div className="flex-1 min-w-0">
              {href ? (
                <AttachmentLink
                  href={href}
                  name={file.original_name}
                  contentType={file.content_type}
                />
              ) : (
                <p className="text-sm font-medium truncate">
                  {file.original_name}
                </p>
              )}
              <p className="text-xs text-on-muted">
                {formatBytes(file.size_bytes)}
              </p>
            </div>
            {canWrite && (
              <Button
                type="button"
                variant="ghost"
                size="iconSm"
                onClick={() => setDoomed(file)}
                disabled={remove.isPending}
                aria-label={t("attachments.deleteFile", {
                  name: file.original_name,
                })}
                className="text-on-muted hover:text-red-600"
              >
                <Trash2 size={14} />
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );

  let shown: React.ReactNode = files.length > 0 ? rows : null;
  if (list.isError) {
    shown = <QueryFailure error={list.error} onRetry={() => list.refetch()} />;
  } else if (list.isLoading) {
    shown = (
      <div className="flex justify-center py-4">
        <Loader2 size={20} className="animate-spin text-on-muted" />
      </div>
    );
  }

  return {
    count: files.length,
    canWrite,
    uploading: upload.isPending,
    pick: () => fileInput.current?.click(),
    /** The files, their loading or their failure; null when there are none. */
    shown,
    /** The hidden input and the deleting question, mounted once. */
    controls: canWrite ? (
      <>
        <input
          ref={fileInput}
          type="file"
          className="hidden"
          accept={ATTACHMENT_FILE_ACCEPT}
          onChange={onPick}
          aria-label={t("attachments.upload")}
          data-testid="maker-run-attachment-input"
        />
        <ConfirmDialog
          open={doomed !== null}
          title={t("attachments.confirmDeleteTitle")}
          message={t("attachments.confirmDeleteMessage", {
            name: doomed?.original_name ?? "",
          })}
          confirmLabel={t("attachments.delete")}
          cancelLabel={t("create.cancel")}
          variant="danger"
          onConfirm={() => {
            const file = doomed;
            setDoomed(null);
            if (file) void onDelete(file);
          }}
          onCancel={() => setDoomed(null)}
        />
      </>
    ) : null,
  };
}
