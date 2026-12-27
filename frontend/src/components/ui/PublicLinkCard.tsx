import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Download, Link2 } from "lucide-react";

import { Badge } from "@/components/ui/Badge";
import { Button, buttonVariants } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { QueryResult } from "@/components/ui/QueryResult";
import { queryKeys } from "@/hooks/queries/keys";
import { api } from "@/lib/api/client";
import { useAppMutation } from "@/lib/api/mutationFactory";
import { copyTextOrExplain } from "@/lib/clipboard";
import type { components } from "@/types/api-generated";

type PublicLink = components["schemas"]["PublicLinkState"];

/**
 * One record's public link: its address and QR code, and what can be done with it.
 *
 * The module's router offers the link the way `PublicLinks` has it: `GET` reads it,
 * `POST` issues it, `POST …/replace` replaces it and `DELETE` switches it off.
 */
export function PublicLinkCard({
  endpoint,
  canWrite,
}: {
  /** The link's own path, e.g. `/example-widgets/<id>/public-link`. */
  endpoint: string;
  /** Without it the link is shown and copied, and nothing about it changes. */
  canWrite: boolean;
}) {
  const link = useQuery({
    queryKey: queryKeys.publicLinks.record(endpoint),
    queryFn: async () => (await api.get<PublicLink>(endpoint)).data,
  });

  return (
    <QueryResult query={link}>
      {(shown) => (
        <LinkState endpoint={endpoint} canWrite={canWrite} link={shown} />
      )}
    </QueryResult>
  );
}

const STATE = {
  none: "publicLink.state.none",
  active: "publicLink.state.active",
  off: "publicLink.state.off",
} as const;

function useLinkChange(
  endpoint: string,
  change: () => Promise<{ data: PublicLink }>,
) {
  return useAppMutation(
    async () => (await change()).data,
    (client, changed) => {
      client.setQueryData(queryKeys.publicLinks.record(endpoint), changed);
    },
  );
}

function LinkState({
  endpoint,
  canWrite,
  link,
}: {
  endpoint: string;
  canWrite: boolean;
  link: PublicLink;
}) {
  const { t } = useTranslation("common");
  const issue = useLinkChange(endpoint, () => api.post(endpoint));
  const replace = useLinkChange(endpoint, () =>
    api.post(`${endpoint}/replace`),
  );
  const switchOff = useLinkChange(endpoint, () => api.delete(endpoint));
  const [asking, setAsking] = useState<"replace" | "off" | null>(null);
  const works = link.state === "active";

  const copy = async (url: string) => {
    if (await copyTextOrExplain(url, t("copy.failed"))) {
      toast.success(t("publicLink.copied"));
    }
  };

  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="m-0 text-sm md:text-base font-semibold">
          {t("publicLink.title")}
        </h2>
        <Badge variant={works ? "success" : "secondary"}>
          {t(STATE[link.state])}
        </Badge>
      </div>
      <p className="m-0 max-w-prose text-sm text-on-secondary">
        {works ? t("publicLink.seenBy") : t("publicLink.intro")}
      </p>
      {works ? <Address link={link} /> : null}

      <div className="flex flex-wrap justify-end gap-2">
        {canWrite && works ? (
          <>
            <Button variant="ghostDanger" onClick={() => setAsking("off")}>
              {t("publicLink.switchOff")}
            </Button>
            <span aria-hidden className="mx-1 h-5 w-px self-center bg-border" />
            <Button variant="outline" onClick={() => setAsking("replace")}>
              {t("publicLink.newLink")}
            </Button>
          </>
        ) : null}
        {canWrite && !works ? (
          <Button isLoading={issue.isPending} onClick={() => issue.mutate()}>
            {t("publicLink.create")}
          </Button>
        ) : null}
        {link.url ? (
          <Button onClick={() => void copy(link.url!)}>
            {t("publicLink.copy")}
          </Button>
        ) : null}
      </div>

      <ConfirmDialog
        open={asking === "replace"}
        title={t("publicLink.replaceTitle")}
        message={t("publicLink.replaceMessage")}
        confirmLabel={t("publicLink.newLink")}
        variant="warning"
        onConfirm={async () => {
          await replace.mutateAsync();
          setAsking(null);
        }}
        onCancel={() => setAsking(null)}
      />
      <ConfirmDialog
        open={asking === "off"}
        title={t("publicLink.offTitle")}
        message={t("publicLink.offMessage")}
        confirmLabel={t("publicLink.switchOff")}
        variant="danger"
        onConfirm={async () => {
          await switchOff.mutateAsync();
          setAsking(null);
        }}
        onCancel={() => setAsking(null)}
      />
    </Card>
  );
}

function Address({ link }: { link: PublicLink }) {
  const { t } = useTranslation("common");
  if (!link.url || !link.qr) {
    return (
      <p className="m-0 rounded-lg bg-amber-100 p-3 text-sm text-on-warning">
        {t("publicLink.unreadable")}
      </p>
    );
  }
  return (
    <>
      <p className="m-0 flex items-start gap-2 rounded-lg bg-surface-raised p-3 text-sm text-on">
        <Link2 size={16} aria-hidden className="mt-0.5 shrink-0" />
        <span className="min-w-0 break-all">
          <span className="sr-only">{t("publicLink.address")}: </span>
          {link.url}
        </span>
      </p>
      {link.private_address ? (
        <p className="m-0 rounded-lg bg-amber-100 p-3 text-sm text-on-warning">
          {t("publicLink.privateAddress")}
        </p>
      ) : null}
      <div className="flex flex-col items-center gap-2">
        <img
          src={link.qr}
          alt={t("publicLink.qr")}
          className="h-40 w-40 rounded-lg border border-border bg-white"
        />
        <a
          href={link.qr}
          download="public-link.png"
          className={buttonVariants({ variant: "outline" })}
        >
          <Download size={16} aria-hidden />
          {t("publicLink.downloadQr")}
        </a>
      </div>
    </>
  );
}
