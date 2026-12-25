import { toast } from "sonner";
import i18n from "@/i18n/config";
import { ReadableError } from "@/lib/errors";

const DEFAULT_MAX_SIZE = 10 * 1024 * 1024; // 10 MB

/**
 * The cap every interface image shares: the product photo, the organization
 * logo, the recipe cover. Hand-synced with the backend routes' own caps; tests
 * on both sides pin the number, so change both together.
 */
export const IMAGE_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;

/**
 * What a file picker for an attachment offers. Hand-synced with what the backend
 * accepts (`ATTACHMENT_CONTENT_TYPES` in
 * `backend/app/core/upload_validation.py`): no `.doc`, which it refuses.
 * `image/*` rather than extensions keeps the phone's camera on offer; the
 * server still decides which images pass.
 */
export const ATTACHMENT_FILE_ACCEPT = "image/*,.pdf,.txt,.zip,.docx,.xls,.xlsx";

/** Whether the file is small enough, with a toast saying so when it is not. */
export function validateFileSize(
  file: File,
  maxSize = DEFAULT_MAX_SIZE,
): boolean {
  if (file.size > maxSize) {
    toast.error(tooLarge(maxSize));
    return false;
  }
  return true;
}

/**
 * The same check for a request that cannot go ahead. The refusal is thrown, not
 * toasted: every caller of an upload toasts its failure, and a `ReadableError`
 * makes that one toast name the limit.
 */
export function assertFileSize(file: File, maxSize = DEFAULT_MAX_SIZE): void {
  if (file.size > maxSize) throw new ReadableError(tooLarge(maxSize));
}

function tooLarge(maxSize: number): string {
  const maxMB = (maxSize / (1024 * 1024)).toFixed(0);
  return i18n.t("common:errors.fileTooLarge", { maxMB });
}
