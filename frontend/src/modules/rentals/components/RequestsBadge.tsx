import { Badge } from "@/module-sdk";

import { useRequests } from "../hooks/useCustomerPage";

/**
 * How many requests wait for an answer, beside the tab. Nothing at zero, and
 * nothing while the number is unknown.
 */
export function RequestsBadge() {
  const { data, isLoading, isError } = useRequests(false);
  if (isLoading || isError || !data?.total) return null;
  return (
    <Badge
      data-testid="rental-requests-badge"
      className="min-w-[18px] justify-center rounded-full px-1"
    >
      {data.total > 99 ? "99+" : data.total}
    </Badge>
  );
}
