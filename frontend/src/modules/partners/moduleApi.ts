/**
 * What the partners module publishes to the modules that depend on it: the only file
 * `check:boundaries` lets them import. Add a name when a second module needs it;
 * removing or renaming one breaks them.
 */
// The inline "new partner" form a supplier or customer field opens, and the layer that
// keeps it above the dialog it was opened from.
export { PartnerInlineCreate } from "./components/PartnerInlineCreate";
export { CustomerPicker } from "./components/CustomerPicker";
export type { CustomerPickerHandle } from "./components/CustomerPicker";
export { usePartnerCreateLayer } from "./hooks/usePartnerCreateLayer";
// The banner a list shows while it is filtered to one partner.
export { PartnerFilterBanner } from "./components/PartnerFilterBanner";
