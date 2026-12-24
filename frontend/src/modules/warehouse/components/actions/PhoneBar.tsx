import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Camera, Search } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";

/** Two labels side by side stay on one line down to the narrowest phone. */
export const PHONE_BAR_BUTTON =
  "gap-2 px-2 [&>svg]:shrink-0 max-[359px]:text-sm";

/**
 * The buttons of a phone's pinned bar, side by side. Once goods are listed the
 * second button posts them, and its words are longer than "Scan".
 */
export function PhoneBarRow({
  listed,
  children,
}: {
  listed: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex w-full gap-2 [&>*]:min-w-0",
        listed ? "[&>*]:flex-auto" : "[&>*]:flex-1 max-[359px]:[&>*]:flex-auto",
      )}
    >
      {children}
    </div>
  );
}

/** The camera: the bar's main button until there is something to post. */
export function PhoneScanButton({
  variant,
  onClick,
}: {
  variant: "default" | "outline";
  onClick: () => void;
}) {
  const { t } = useTranslation("warehouse");
  return (
    <Button
      type="button"
      variant={variant}
      size="lg"
      className={PHONE_BAR_BUTTON}
      leftIcon={<Camera size={20} />}
      onClick={onClick}
    >
      {t("scan.open")}
    </Button>
  );
}

/** The other way in, for goods whose code is missing or unreadable. */
export function TypeNameButton({
  variant,
  className,
  onClick,
}: {
  variant: "ghost" | "outline";
  className?: string;
  onClick: () => void;
}) {
  const { t } = useTranslation("warehouse");
  return (
    <Button
      type="button"
      variant={variant}
      size="lg"
      className={cn(PHONE_BAR_BUTTON, className)}
      leftIcon={<Search size={20} />}
      onClick={onClick}
    >
      {t("receive.phone.typeName")}
    </Button>
  );
}
