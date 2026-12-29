import { AlertTriangle, DatabaseBackup } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import type { Backup, Backups } from "@/lib/api/admin";
import { BACKUP_GUIDE_URL, RESTORE_GUIDE_URL } from "@/lib/userGuide";
import { PhoneList, PhoneListRow, Table, TableOrCards, Th } from "@/module-sdk";
import {
  formatBytes,
  formatDateTime,
  formatNumberLocale,
} from "@/utils/formatters";
import { OutLink } from "./OutLink";
import { isBackingUp } from "../hooks/useBackups";

const COUNTS = ["products", "stock_records", "people", "files"] as const;
type Count = (typeof COUNTS)[number];

/** What is wrong with the backups, the worst first; nothing when all is well. */
function BackupProblems({ backups }: { backups: Backups }) {
  const { t } = useTranslation("common");
  const { failure } = backups;
  const problems = [
    backups.is_stopped && t("settings.backups.stopped"),
    failure &&
      // i18n-keys: database | files
      t(`settings.backups.failed.${failure.part}`, {
        date: formatDateTime(failure.since),
      }),
    !backups.is_responding && t("settings.backups.silent"),
  ].filter(Boolean);
  if (problems.length === 0) return null;
  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-on-warning"
    >
      <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      <div className="space-y-1">
        {problems.map((problem) => (
          <p key={String(problem)}>{problem}</p>
        ))}
        <p>{t("settings.backups.whereToLook")}</p>
      </div>
    </div>
  );
}

function useBackupWords(filesAreElsewhere: boolean) {
  const { t } = useTranslation("common");
  return {
    // i18n-keys: products | stock_records | people | files
    heading: (what: Count) => t(`settings.backups.count.${what}`),
    keptAs: (backup: Backup) =>
      backup.kept_as
        // i18n-keys: daily | weekly | monthly
        .map((period) => t(`settings.backups.period.${period}`))
        .join(", "),
    size: (backup: Backup) =>
      formatBytes(backup.database_bytes + (backup.files_bytes ?? 0)),
    count: (backup: Backup, what: Count) => {
      if (what === "files" && filesAreElsewhere) return "—";
      if (what === "files" && backup.files_bytes === null) {
        return (
          <span className="text-on-warning">
            {t("settings.backups.filesMissing")}
          </span>
        );
      }
      const count = backup[what];
      return count === null ? "—" : formatNumberLocale(count, 0);
    },
  };
}

function BackupList({ backups }: { backups: Backups }) {
  const { t } = useTranslation("common");
  const words = useBackupWords(backups.files_are_elsewhere);
  const table = (
    <Card className="overflow-hidden">
      <Table caption={t("settings.backups.listTitle")}>
        <thead>
          <tr>
            <Th sort="desc">{t("settings.backups.made")}</Th>
            <Th>{t("settings.backups.keptAs")}</Th>
            {COUNTS.map((what) => (
              <Th key={what} className="text-right">
                {words.heading(what)}
              </Th>
            ))}
            <Th className="text-right">{t("settings.backups.size")}</Th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {backups.backups.map((backup) => (
            <tr key={backup.taken_at}>
              <td className="whitespace-nowrap px-4 py-2 font-medium text-on">
                {formatDateTime(backup.taken_at)}
              </td>
              <td className="px-4 py-2 text-on-secondary">
                {words.keptAs(backup)}
              </td>
              {COUNTS.map((what) => (
                <td
                  key={what}
                  className="px-4 py-2 text-right tabular-nums text-on-secondary"
                >
                  {words.count(backup, what)}
                </td>
              ))}
              <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums text-on-secondary">
                {words.size(backup)}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
  const cards = (
    <PhoneList aria-label={t("settings.backups.listTitle")}>
      {backups.backups.map((backup) => (
        <PhoneListRow
          key={backup.taken_at}
          title={formatDateTime(backup.taken_at)}
          value={words.size(backup)}
          below={
            <dl className="grid grid-cols-2 gap-x-4">
              {COUNTS.map((what) => (
                <div key={what} className="flex justify-between gap-2">
                  <dt>{words.heading(what)}</dt>
                  <dd className="tabular-nums">{words.count(backup, what)}</dd>
                </div>
              ))}
            </dl>
          }
        >
          <p className="text-xs text-on-muted">{words.keptAs(backup)}</p>
        </PhoneListRow>
      ))}
    </PhoneList>
  );
  return <TableOrCards table={table} cards={cards} below="xl" />;
}

/** The backups there are, what is wrong with them, and how one is put back. */
export function BackupsOverview({ backups }: { backups: Backups }) {
  const { t } = useTranslation("common");
  return (
    <div className="space-y-4 md:space-y-6">
      <BackupProblems backups={backups} />
      {isBackingUp(backups) && (
        <p role="status" className="text-sm text-on-secondary">
          {t("settings.backups.inProgress")}
        </p>
      )}

      {backups.backups.length === 0 ? (
        <EmptyState
          icon={DatabaseBackup}
          title={t("settings.backups.none")}
          description={t("settings.backups.noneHint")}
        />
      ) : (
        <BackupList backups={backups} />
      )}
      <p className="text-sm text-on-muted">
        {t("settings.backups.rotation")}
        {backups.files_are_elsewhere &&
          ` ${t("settings.backups.filesElsewhere")}`}
      </p>

      <div className="grid gap-4 md:grid-cols-2 md:gap-6">
        <Card>
          <CardHeader>
            <CardTitle>{t("settings.backups.restoreTitle")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-on-secondary">
            <p>{t("settings.backups.restoreHint")}</p>
            <p>
              {backups.restore_checked_at
                ? t("settings.backups.restoreChecked", {
                    date: formatDateTime(backups.restore_checked_at),
                  })
                : t("settings.backups.restoreNeverChecked")}
            </p>
            <OutLink href={RESTORE_GUIDE_URL}>
              {t("settings.backups.restoreGuide")}
            </OutLink>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>
              {backups.is_encrypted
                ? t("settings.backups.encrypted")
                : t("settings.backups.notEncrypted")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-on-secondary">
            <p>
              {backups.is_encrypted
                ? t("settings.backups.encryptedHint")
                : t("settings.backups.notEncryptedHint")}
            </p>
            <OutLink href={BACKUP_GUIDE_URL}>
              {t("settings.backups.guide")}
            </OutLink>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
