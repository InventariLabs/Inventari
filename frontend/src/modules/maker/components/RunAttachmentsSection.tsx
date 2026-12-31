import { useTranslation } from "react-i18next";
import { Paperclip, Upload } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { useRunFiles } from "@/modules/maker/components/RunFiles";

/** The card of an open run's photos and files. */
export function RunAttachmentsSection({ orderId }: { orderId: string }) {
  const { t } = useTranslation("maker");
  const files = useRunFiles(orderId);

  return (
    <Card data-testid="maker-run-attachments">
      <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <CardTitle className="text-sm flex items-center gap-2">
          <Paperclip size={14} />
          {t("attachments.title")}
          {files.count > 0 && (
            <span className="text-xs text-on-muted font-normal">
              ({files.count})
            </span>
          )}
        </CardTitle>
        {files.canWrite && (
          <Button
            variant="outline"
            size="sm"
            leftIcon={<Upload size={14} />}
            onClick={files.pick}
            isLoading={files.uploading}
          >
            {t("attachments.upload")}
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {files.shown ?? (
          <p className="text-xs text-on-muted text-center py-4">
            {t("attachments.empty")}
          </p>
        )}
      </CardContent>
      {files.controls}
    </Card>
  );
}
