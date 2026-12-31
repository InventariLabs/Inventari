import type { ComponentProps } from "react";
import type { DocumentActionButtons } from "@/modules/warehouse/components/DocumentActionButtons";

type Props = ComponentProps<typeof DocumentActionButtons>;

/** A header row's inputs side by side, so a spec overrides any one by name. */
export type FlatActionProps = Props["doc"] &
  NonNullable<Props["approval"]> &
  Props["scan"] &
  Props["pending"] &
  Props["handlers"] &
  Pick<Props, "others" | "t">;

/** The row reads only its own names out of a group, so each gets them all. */
export function groupActionProps({ others, t, ...flat }: FlatActionProps) {
  return {
    doc: flat,
    approval: flat,
    scan: flat,
    pending: flat,
    handlers: flat,
    others,
    t,
  };
}
