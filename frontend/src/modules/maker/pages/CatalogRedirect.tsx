import { Navigate } from "react-router-dom";

/**
 * Sends an address with no screen of its own to the catalog, so a typed or
 * saved link lands on the recipes rather than on a not-found page:
 *
 * - `/maker/recipes`, the parent of every recipe's address;
 * - `/maker/bom`, a removed second formula editor that bookmarks still name.
 *   Its old `?parent=` product is deliberately dropped: a product can own
 *   several formulas.
 */
export default function CatalogRedirect() {
  return <Navigate to="/maker" replace />;
}
