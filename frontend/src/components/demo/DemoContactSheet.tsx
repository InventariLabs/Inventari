import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Check, Copy } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";
import { useAutoResetFlag } from "@/hooks/useAutoResetFlag";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/utils";
import { DISCUSSIONS_URL } from "./links";

const CONTACT_ADDRESS = "contact@inventari.app";
const SECURITY_POLICY_URL =
  "https://github.com/InventariLabs/Inventari/security/policy";

function OutsideLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="font-medium text-on-primary underline decoration-2 underline-offset-4"
    >
      {children}
    </a>
  );
}

/**
 * Where a visitor of the demo writes, and what to put in the letter. The
 * letter leaves from the visitor's own mail program: the app has no field for
 * it, sends nothing and keeps nothing, which the demo's privacy page relies
 * on. The address and its Copy button serve whoever has no mail program here.
 */
export function DemoContactSheet({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation(["auth", "common"]);
  const [copied, markCopied] = useAutoResetFlag(2000);
  const [copyRefused, setCopyRefused] = useState(false);

  const copyAddress = async () => {
    const landed = (await copyText(CONTACT_ADDRESS)) === "copied";
    setCopyRefused(!landed);
    if (landed) markCopied();
  };

  const title = t("auth:demo.writeToUs");
  const mailto = `mailto:${CONTACT_ADDRESS}?subject=${encodeURIComponent(
    t("auth:demo.contactSubject"),
  )}`;

  return (
    <Sheet open onClose={onClose} aria-label={title}>
      <SheetHeader title={title} onClose={onClose} />
      <SheetBody className="p-5 space-y-3.5 md:space-y-5 text-sm text-on-secondary">
        <p className="text-on">{t("auth:demo.contactIntro")}</p>
        <div className="space-y-1.5">
          <div className="flex items-end gap-2">
            <Input
              readOnly
              label={t("auth:demo.contactAddress")}
              value={CONTACT_ADDRESS}
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button
              variant="outline"
              className="shrink-0"
              onClick={copyAddress}
              leftIcon={copied ? <Check size={16} /> : <Copy size={16} />}
            >
              {copied ? t("common:actions.copied") : t("auth:demo.contactCopy")}
            </Button>
          </div>
          {copyRefused && (
            <p role="alert" className="text-xs text-on-warning">
              {t("common:copy.selectManually")}
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <p>{t("auth:demo.contactHelps")}</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>{t("auth:demo.contactHelpGoal")}</li>
            <li>{t("auth:demo.contactHelpStop")}</li>
            <li>{t("auth:demo.contactHelpReply")}</li>
          </ul>
        </div>
        <p>
          {t("auth:demo.contactPublic")}{" "}
          <OutsideLink href={DISCUSSIONS_URL}>
            {t("auth:demo.discussionsLink")}
          </OutsideLink>{" "}
          {t("auth:demo.contactPublicNote")}
        </p>
        <p>
          {t("auth:demo.contactSecurity")}{" "}
          <OutsideLink href={SECURITY_POLICY_URL}>
            {t("auth:demo.contactSecurityLink")}
          </OutsideLink>
        </p>
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button variant="outline" onClick={onClose}>
            {t("common:actions.close")}
          </Button>
          <a
            href={mailto}
            className={cn(
              buttonVariants({ variant: "primary" }),
              // The row stretches its buttons on a phone; this one is a link.
              "flex-1 whitespace-nowrap sm:flex-initial",
            )}
          >
            {t("auth:demo.contactOpenMail")}
          </a>
        </SheetActions>
      </SheetFooter>
    </Sheet>
  );
}
