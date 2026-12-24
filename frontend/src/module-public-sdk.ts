/**
 * The frontend SDK for a page without an account — the door beside
 * `@/module-sdk` that such a page reaches Core through.
 *
 * `@/module-sdk` re-exports the module registry, which the public tree must
 * never load (`check:public-bundle`). So a login-free page imports from here,
 * and this file holds only what a visitor with no account may be handed: no
 * registry, no signed-in client, no hook that asks what a user may do. A name
 * added here ships to strangers; removing or renaming one is a breaking change.
 *
 * The page itself is declared in `modules/<name>/public.ts`
 * (`PublicPageDeclaration`); docs/FRONTEND_MODULE_GUIDE.md, "A page without an
 * account".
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
export { Input } from "@/components/ui/Input";
export { NativeSelect } from "@/components/ui/NativeSelect";
export { Textarea } from "@/components/ui/Textarea";
export { default as LoadingSpinner } from "@/components/LoadingSpinner";

// The languages, and values printed in the reader's.
export { SUPPORTED_LANGUAGES, type Language } from "@/i18n/languages";
// Re-export from the module that defines it: `utils/helpers` re-exports the
// date formatters beside the location and expiry helpers, which would pull
// that whole chunk into every public page that only needs a date.
export { formatDate } from "@/utils/formatters";
export { decimalForInput, formatQuantityLocale } from "@/utils/formatters";
export { downloadBlob } from "@/utils/downloadBlob";

export { useDebounce } from "@/hooks/useDebounce";
export { cn } from "@/lib/utils";
export {
  categoryLabel,
  formatQuantityLocalized,
  makeTDynamic,
  unitLabel,
} from "@/lib/i18nHelpers";
