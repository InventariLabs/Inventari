import { toast } from "sonner";
import { extractApiError } from "@/lib/errors";

/**
 * Run an async action and toast its outcome: `success` when it is given, or the
 * API's reason with `errorFallback` behind it.
 *
 * Returns the resolved value, or `undefined` when the action failed.
 */
export async function runWithToast<T>(
  fn: () => Promise<T>,
  opts: { success?: string; errorFallback: string },
): Promise<T | undefined> {
  try {
    const result = await fn();
    if (opts.success) {
      toast.success(opts.success);
    }
    return result;
  } catch (err) {
    toast.error(extractApiError(err, opts.errorFallback));
    return undefined;
  }
}
