import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Phone } from "lucide-react";

import {
  Button,
  buttonVariants,
  copyTextOrExplain,
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
  Textarea,
} from "@/module-sdk";

import type { RequestAnswer } from "../api/customerPage";

/** The answer the application could not send, for the organization to pass on. */
export function PassAnswerSheet({
  answer,
  onClose,
}: {
  answer: RequestAnswer;
  onClose: () => void;
}) {
  const { t } = useTranslation(["rentals", "common"]);
  const copy = async () => {
    if (await copyTextOrExplain(answer.message, t("common:copy.failed"))) {
      toast.success(t("requests.answer.copied"));
    }
  };
  return (
    <Sheet
      open
      onClose={onClose}
      maxWidth="md"
      aria-label={t("requests.answer.title")}
    >
      <SheetHeader title={t("requests.answer.title")} onClose={onClose} />
      <SheetBody className="flex flex-col gap-3 p-5">
        <p className="m-0 font-semibold text-on">
          {[answer.name, answer.phone].filter(Boolean).join(", ")}
        </p>
        <p className="m-0 text-sm text-on-secondary">
          {answer.email
            ? t("requests.answer.notSent")
            : t("requests.answer.noAddress")}
        </p>
        <Textarea
          label={t("requests.answer.message")}
          value={answer.message}
          readOnly
          rows={5}
        />
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          {answer.phone ? (
            <a
              href={`tel:${answer.phone.replace(/\s/g, "")}`}
              className={buttonVariants({ variant: "outline" })}
            >
              <Phone size={16} aria-hidden />
              {t("requests.call")}
            </a>
          ) : null}
          <Button type="button" variant="primary" onClick={() => void copy()}>
            {t("requests.answer.copy")}
          </Button>
        </SheetActions>
      </SheetFooter>
    </Sheet>
  );
}
