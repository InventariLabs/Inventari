import { useTranslation } from "react-i18next";
import { Check, Circle } from "lucide-react";
import { checkPasswordRules, PASSWORD_RULES } from "@/lib/passwordPolicy";

interface Props {
  value: string;
}

/**
 * The password rules, shown before anything is typed and ticked off as the
 * reader types. A rule the reader only meets by failing a submit is a rule
 * the screen kept to itself.
 */
export function PasswordRules({ value }: Props) {
  const { t } = useTranslation("auth");
  const met = checkPasswordRules(value);
  // Nothing is met before anything is typed. The length ceiling holds for an
  // empty field by arithmetic alone, and a green tick on a rule nobody has
  // reached yet reads as progress the reader has not made.
  const ticked = (rule: (typeof PASSWORD_RULES)[number]) =>
    value.length > 0 && met[rule];

  return (
    <div
      className="rounded-xl bg-surface px-3 py-2.5"
      data-testid="password-rules"
    >
      <p className="text-xs font-medium text-on-secondary mb-1.5">
        {t("passwordPolicy.rulesTitle")}
      </p>
      <ul className="space-y-1">
        {PASSWORD_RULES.map((rule) => (
          <li
            key={rule}
            className={`flex items-center gap-1.5 text-xs ${
              ticked(rule) ? "text-accent-600 font-medium" : "text-on-muted"
            }`}
            data-testid={`password-rule-${rule}`}
          >
            {ticked(rule) ? (
              <Check size={13} aria-hidden />
            ) : (
              <Circle size={13} aria-hidden />
            )}
            <span>{t(`passwordPolicy.rules.${rule}`)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
