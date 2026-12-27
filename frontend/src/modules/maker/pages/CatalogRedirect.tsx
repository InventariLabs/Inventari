import { Navigate } from "react-router-dom";

/**
 * Sends an address with no screen of its own to the catalog, not to a not-found
 * page:
 *
 * - `/maker/recipes`, the parent of every recipe's address;
 * - `/maker/bom`, which bookmarks still name. Its `?parent=` product is
 *   deliberately dropped: a product can own several formulas.
 */
export default function CatalogRedirect() {
  return <Navigate to="/maker" replace />;
}
