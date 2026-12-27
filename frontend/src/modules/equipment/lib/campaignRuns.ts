import type { TFunction } from "i18next";
import { toast } from "sonner";
import type {
  LaunchResult,
  ReminderRunResult,
} from "@/modules/equipment/api/equipment_campaigns";

/** Says what a reminder run did, and why if it sent nothing: never a silent zero. */
export function announceReminderRun(t: TFunction, run: ReminderRunResult) {
  const notDelivered = run.not_delivered ?? 0;
  if (run.reminders_sent > 0) {
    toast.success(
      t("equipment:attestation.reminders.sent", { count: run.reminders_sent }),
      notDelivered > 0
        ? {
            description: t("equipment:attestation.reminders.someNotDelivered", {
              count: notDelivered,
            }),
          }
        : undefined,
    );
    return;
  }
  if ((run.awaiting_reply ?? 0) === 0) {
    toast.info(t("equipment:attestation.reminders.nobodyWaiting"));
  } else if (run.email_unavailable) {
    toast.warning(t("equipment:attestation.reminders.noEmail"));
  } else if ((run.reminded_recently ?? 0) >= run.awaiting_reply) {
    toast.info(t("equipment:attestation.reminders.remindedRecently"));
  } else {
    toast.error(t("equipment:attestation.reminders.notDelivered"));
  }
}

/**
 * Says who was asked and who was not (holders without e-mail), or that the
 * organization sends no mail; their links are on the campaign page.
 */
export function announceLaunch(t: TFunction, run: LaunchResult) {
  const skipped = run.skipped_people ?? [];
  const skippedLine =
    skipped.length > 0
      ? t("equipment:attestation.launchResult.skipped", {
          names: skipped.join(", "),
        })
      : undefined;
  if (run.email_unavailable) {
    toast.warning(t("equipment:attestation.launchResult.noEmail"), {
      description: skippedLine,
    });
    return;
  }
  toast.success(
    t("equipment:attestation.launchResult.sent", { count: run.emails_sent }),
    skippedLine || run.emails_failed > 0
      ? {
          description: [
            skippedLine,
            run.emails_failed > 0
              ? t("equipment:attestation.launchResult.failed", {
                  count: run.emails_failed,
                })
              : undefined,
          ]
            .filter(Boolean)
            .join(" "),
        }
      : undefined,
  );
}
