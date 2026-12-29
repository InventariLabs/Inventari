import { Button } from "@/module-sdk";

import type { MoneyStep } from "../hooks/useMoneySteps";
import { CheckRow } from "./ChecklistCard";

/** A payment or deposit step; `leads` when its action is the card's main button. */
export function MoneyRow({
  step,
  leads = false,
  testId,
}: {
  step: MoneyStep | null;
  leads?: boolean;
  testId: string;
}) {
  if (!step) return null;
  return (
    <CheckRow
      testId={testId}
      done={step.done}
      title={step.title}
      note={step.note}
      actions={
        <>
          {step.aside}
          {step.action && !leads ? (
            <Button
              type="button"
              variant="outline"
              isLoading={step.action.isLoading}
              onClick={step.action.onClick}
            >
              {step.action.label}
            </Button>
          ) : null}
        </>
      }
    />
  );
}
