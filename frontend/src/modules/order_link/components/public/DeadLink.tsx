import { useTranslation } from "react-i18next";
import { Link2, Lock } from "lucide-react";

import { Button, PublicPageNotice } from "@/module-public-sdk";

import { useRefusalText, useResendLink } from "../../hooks/usePublicOrder";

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
      <PublicPageNotice
        header={seller}
        icon={Lock}
        title={t("dead.offTitle")}
        body={t("dead.offBody", { seller })}
      />
    );
  }
  return (
    <PublicPageNotice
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
    </PublicPageNotice>
  );
}
