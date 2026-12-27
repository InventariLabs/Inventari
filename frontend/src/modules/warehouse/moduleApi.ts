/**
 * What the warehouse module publishes to modules that depend on it: the one
 * import `check:boundaries` lets through. Removing or renaming a name breaks
 * them, as with the backend's `warehouse_api`.
 */
export { useProductSearch } from "./hooks/useProductSearch";
export { useDocumentProfile } from "./hooks/useDocumentProfile";
export { DocumentStatusBadge } from "./components/DocumentStatusBadge";
export { documentTitle } from "./lib/documentTitle";
export {
  documentsProductsApi,
  type CatalogueSearchResult,
} from "./api/documents_products";
