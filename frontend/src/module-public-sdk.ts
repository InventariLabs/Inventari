/**
 * The frontend SDK for a page without an account, the counterpart of
 * `@/module-sdk`.
 *
 * `@/module-sdk` re-exports the module registry, which the public tree must
 * never load (`check:public-bundle`). This file holds only what a visitor with
 * no account may be handed: no registry, no signed-in client, no hook that asks
 * what a user may do. A name added here ships to strangers; removing or
 * renaming one is a breaking change.
 *
 * The page is declared in `modules/<name>/public.ts` (`PublicPageDeclaration`);
 * see docs/FRONTEND_MODULE_GUIDE.md, "A page without an account".
 */
export type { PublicPageDeclaration } from "@/lib/publicPages";
// The generated wire types, for what a public endpoint answers with.
export type { components } from "@/types/api-generated";

// The HTTP client of a page without an account, the hook every write goes
// through, and the sentence and status of a failed request.
export { publicApi } from "@/lib/api/publicClient";
export { useAppMutation } from "@/lib/api/mutationFactory";
export {
  apiErrorStatus,
  extractApiError,
  extractApiErrorCode,
} from "@/lib/errors";
// The query key registry: `queryKeys.publicPage` is a module's own entry.
export { queryKeys } from "@/hooks/queries/keys";

// The design system.
export { Badge } from "@/components/ui/Badge";
export { Button } from "@/components/ui/Button";
export { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
export { DateInput } from "@/components/ui/DateInput";
export { Input } from "@/components/ui/Input";
export { NativeSelect } from "@/components/ui/NativeSelect";
export {
  PhoneList,
  PhoneListRow,
  type PhoneListRowProps,
} from "@/components/ui/PhoneListRow";
export {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";
export { Textarea } from "@/components/ui/Textarea";
export { default as LoadingSpinner } from "@/components/LoadingSpinner";

// A page behind a public link (`PublicLinks` on the server): the token from the
// address and the header it is sent in, the frame with the owner's name and
// colours, the frame's last line for a page laid out without it, and the pages of a
// link that does not work and of a failed read.
export {
  PoweredByInventari,
  PUBLIC_LINK_HEADER,
  PublicPageFailed,
  PublicPageFrame,
  PublicPageNotice,
  UnknownPublicLink,
  usePublicLinkToken,
} from "@/components/public/PublicPage";

// The languages, and values printed in the reader's.
export { SUPPORTED_LANGUAGES, type Language } from "@/i18n/languages";
// From `utils/formatters`, not `utils/helpers`: that would pull the location
// and expiry helpers into every public page that only needs a date.
export { formatDate } from "@/utils/formatters";
// The locale to hand to `Intl` for a date. English is ordered by the country a
// page sets from its seller.
export { formatLocale, setOrganizationCountry } from "@/utils/formatters";
// A stored instant on the clock of whoever's page it is, not the visitor's.
export { formatDateInZone } from "@/utils/formatters";
export {
  decimalForInput,
  formatQuantityLocale,
  typedDecimal,
} from "@/utils/formatters";
export { downloadBlob } from "@/utils/downloadBlob";
// Copy, or show the text to select by hand where the browser refuses.
export { copyTextOrExplain } from "@/lib/clipboard";

export { useDebounce } from "@/hooks/useDebounce";
export { cn } from "@/lib/utils";
export {
  categoryLabel,
  formatQuantityLocalized,
  makeTDynamic,
  unitLabel,
} from "@/lib/i18nHelpers";
