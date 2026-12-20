import { useTranslation } from "react-i18next";

import { InlineQueryError, isForbiddenError } from "@/module-sdk";

interface Choice {
  isError: boolean;
  error: unknown;
  refetch: () => unknown;
}

/** Says that some of a form's lists did not load, and reads those again. */
export function ChoicesFailed({ choices }: { choices: Choice[] }) {
  const { t } = useTranslation("rentals");
  const failed = choices.filter((choice) => choice.isError);
  if (failed.length === 0) return null;
  // A refusal offers no retry, so it speaks only when nothing else failed.
  const first =
    failed.find((choice) => !isForbiddenError(choice.error)) ?? failed[0];
  return (
    <InlineQueryError
      error={first.error}
      message={t("errors.loadChoices")}
      onRetry={() => failed.forEach((choice) => void choice.refetch())}
    />
  );
}
