import { Navigate, useLocation } from "react-router-dom";
import { useAsksOnly } from "@/modules/warehouse/hooks/useAsksOnly";
import { FILTER_PARAMS } from "@/modules/warehouse/hooks/useDocumentsList";

/**
 * Old warehouse addresses, redirected with query and hash. A filtered one goes
 * to the document list: History reads no filter and would show everything.
 */
const NEW_ADDRESS: Readonly<Record<string, string>> = {
  "/warehouse": "/warehouse/history",
  "/warehouse/profile": "/warehouse/settings",
};

function landingFor(pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  if (pathname === "/warehouse" && FILTER_PARAMS.some((p) => params.has(p))) {
    return "/warehouse/all";
  }
  return NEW_ADDRESS[pathname] ?? "/warehouse/todo";
}

export default function DocumentsLegacyRedirect() {
  const { pathname, search, hash } = useLocation();
  if (useAsksOnly()) return <Navigate to="/warehouse/requests" replace />;
  return (
    <Navigate to={`${landingFor(pathname, search)}${search}${hash}`} replace />
  );
}
