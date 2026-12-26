import { useTranslation } from "react-i18next";
import { HelpCircle, Link2, Lock, type LucideIcon } from "lucide-react";

import { Button, Card, CardTitle } from "@/module-public-sdk";

import { useRefusalText, useResendLink } from "../../hooks/usePublicOrder";

function Notice({
  header,
  icon: Icon,
  title,
  body,
  children,
}: {
  header: string;
  icon: LucideIcon;
  title: string;
  body: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-surface">
      <header className="border-b border-border bg-surface-card p-4">
        <p className="mx-auto my-0 w-full max-w-md text-base md:text-lg font-semibold text-on">
          {header}
        </p>
      </header>
      <div className="flex flex-1 items-center justify-center p-4">
        <Card className="flex w-full max-w-md flex-col items-center gap-3 p-6 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-raised text-on-secondary">
            <Icon size={22} aria-hidden />
          </span>
          <CardTitle as="h1">{title}</CardTitle>
          <p className="m-0 text-sm text-on-secondary">{body}</p>
          {children}
        </Card>
      </div>
    </div>
  );
}

export function UnknownLink() {
  const { t } = useTranslation("order_link");
  return (
    <Notice
      header={t("dead.unknownHeader")}
      icon={HelpCircle}
      title={t("dead.unknownTitle")}
      body={t("dead.unknownBody")}
    />
  );
}

/** A link that was replaced offers the current one; a switched-off one does not. */
export function DeadLink({
  token,
  status,
  seller,
}: {
  token: string;
  status: string;
  seller: string;
}) {
  const { t } = useTranslation("order_link");
  const resend = useResendLink(token);
  const refusal = useRefusalText();

  if (status !== "replaced") {
    return (
      <Notice
        header={seller}
        icon={Lock}
        title={t("dead.offTitle")}
        body={t("dead.offBody", { seller })}
      />
    );
  }
  return (
    <Notice
      header={seller}
      icon={Link2}
      title={t("dead.replacedTitle")}
      body={t("dead.replacedBody", { seller })}
    >
      {resend.isSuccess ? (
        <p
          role="status"
          className="m-0 w-full rounded-lg bg-primary-50 p-3 dark:bg-primary-900/30 text-sm font-semibold text-on"
        >
          {t("dead.resent")}
        </p>
      ) : (
        <>
          <Button
            className="w-full"
            isLoading={resend.isPending}
            onClick={() => resend.mutate()}
          >
            {t("dead.resend")}
          </Button>
          <p className="m-0 text-sm text-on-muted">
            {t("dead.resendHint", { seller })}
          </p>
          {resend.error ? (
            <p role="alert" className="m-0 text-sm text-on-danger">
              {refusal(resend.error)}
            </p>
          ) : null}
        </>
      )}
    </Notice>
  );
}
