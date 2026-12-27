import { Fragment, useState } from "react";

import { useAutoResetFlag } from "@/hooks/useAutoResetFlag";
import { useTranslation } from "react-i18next";
import { Check, Copy, Mail } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { copyText } from "@/lib/clipboard";
import { Sheet } from "@/components/ui/Sheet";

interface InviteLinkDialogProps {
  /** The address the invitation was issued for. */
  email: string;
  link: string;
  onClose: () => void;
}

/**
 * The link with a line-break opportunity after each URL separator, so a phone
 * can show all of it. The browser's break-anywhere would cut the code in half,
 * where a reader copying it by hand could stop.
 */
function BreakableLink({ link }: { link: string }) {
  const parts = link.split(/([?&=/#])/);
  return (
    <>
      {parts.map((part, index) => (
        <Fragment key={index}>
          {part}
          {/^[?&=/#]$/.test(part) && <wbr />}
        </Fragment>
      ))}
    </>
  );
}

/**
 * The invitation link, in a dialog like the API key's: something the reader has
 * to carry somewhere themselves.
 *
 * It is not shown only once: the invitation's row menu offers Copy link for as
 * long as it is pending.
 */
export default function InviteLinkDialog({
  email,
  link,
  onClose,
}: InviteLinkDialogProps) {
  const { t } = useTranslation("common");
  const [copied, copy] = useAutoResetFlag(2000);
  // In an organization that sends no mail this link is the only way to a second
  // user, so a failed copy has to say how to carry it by hand.
  const [failed, setFailed] = useState(false);

  const handleCopy = async () => {
    if ((await copyText(link)) === "copied") {
      setFailed(false);
      copy();
    } else {
      setFailed(true);
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      maxWidth="md"
      aria-label={t("settings.organization.inviteLinkTitle")}
    >
      <div className="flex items-center gap-3 p-5 border-b border-border">
        <div className="w-9 h-9 rounded-xl bg-primary-50 dark:bg-primary-500/15 flex items-center justify-center shrink-0">
          <Mail size={18} className="text-on-primary" />
        </div>
        <h2 className="text-base font-semibold text-on">
          {t("settings.organization.inviteLinkTitle")}
        </h2>
      </div>

      <div className="p-5 space-y-4 flex-1 overflow-y-auto">
        <p className="text-sm text-on-secondary">
          {t("settings.organization.inviteLinkHint", { email })}
        </p>

        <div className="space-y-2">
          <div className="w-full rounded-xl bg-surface-inset border border-border px-4 py-3 min-h-record-row flex items-center">
            <code className="text-sm font-mono text-on break-words select-all leading-relaxed">
              <BreakableLink link={link} />
            </code>
          </div>
          <Button
            variant="outline"
            className="w-full"
            onClick={() => void handleCopy()}
            leftIcon={
              copied ? (
                <Check size={16} className="text-accent-500" />
              ) : (
                <Copy size={16} />
              )
            }
          >
            {copied
              ? t("settings.organization.inviteLinkCopied")
              : t("settings.organization.inviteLinkCopy")}
          </Button>
          {failed && (
            <p
              data-testid="copy-link-manual-hint"
              className="text-xs text-on-warning"
            >
              {t("copy.selectManually")}
            </p>
          )}
        </div>
      </div>

      <div className="px-5 pb-5">
        <Button
          variant="primary"
          className="bar-controls w-full"
          onClick={onClose}
        >
          {t("settings.organization.inviteLinkDone")}
        </Button>
      </div>
    </Sheet>
  );
}
