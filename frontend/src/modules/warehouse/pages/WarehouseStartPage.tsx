import { Navigate } from "react-router-dom";
import { useAsksOnly } from "@/modules/warehouse/hooks/useAsksOnly";
import DocumentsTodoPage from "./DocumentsTodoPage";

/**
 * Where the warehouse opens: its To do list, and for somebody who may only ask
 * for goods, their own requests.
 */
export default function WarehouseStartPage() {
  if (useAsksOnly()) return <Navigate to="/warehouse/requests" replace />;
  return <DocumentsTodoPage />;
}
