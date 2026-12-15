import { useTranslation } from "react-i18next";

import { Button, Card, CardTitle } from "@/module-public-sdk";

import { useRefusalText, useResendLink } from "../../hooks/usePublicOrder";

function Notice({
  header,
  title,
  body,
  children,
}: {
  header: string;
  title: string;
  body: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col items-center gap-3 bg-surface p-4">
      <p className="m-0 text-sm font-semibold text-on-secondary">{header}</p>
      <Card className="flex w-full max-w-md flex-col gap-3 p-6">
        <CardTitle as="h1">{title}</CardTitle>
        <p className="m-0 text-sm text-on-secondary">{body}</p>
        {children}
      </Card>
    </div>
  );
}

export function UnknownLink() {
  const { t } = useTranslation("order_link");
  return (
    <Notice
      header={t("dead.unknownHeader")}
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
        title={t("dead.offTitle")}
        body={t("dead.offBody", { seller })}
      />
    );
  }
  return (
    <Notice
      header={seller}
      title={t("dead.replacedTitle")}
      body={t("dead.replacedBody", { seller })}
    >
      {resend.isSuccess ? (
        <p role="status" className="m-0 text-sm font-semibold text-on">
          {t("dead.resent")}
        </p>
      ) : (
        <>
          <Button isLoading={resend.isPending} onClick={() => resend.mutate()}>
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
