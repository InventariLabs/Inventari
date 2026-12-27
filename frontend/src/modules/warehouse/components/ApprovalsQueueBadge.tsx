import { useModules } from "@/contexts/ModulesContext";
import { useAwaitingApprovalDocuments } from "@/modules/warehouse/hooks/useAwaitingApprovalDocuments";
import { cn } from "@/lib/utils";

/**
 * Pending-approval count badge for the documents submenu. Renders nothing while
 * loading, on error, at zero or with the approvals module off. Shares the query
 * cache with the approvals queue page, so opening the nav adds no request of
 * its own.
 */
export function ApprovalsQueueBadge({ className }: { className?: string }) {
  const { isModuleEnabled } = useModules();
  const enabled = isModuleEnabled("approvals");
  const { data, isLoading, isError } = useAwaitingApprovalDocuments({
    enabled,
  });

  if (!enabled || isLoading || isError) return null;

  const count = data?.total ?? data?.items?.length ?? 0;
  if (count <= 0) return null;

  return (
    <span
      data-testid="approvals-queue-badge"
      className={cn(
        "inline-flex items-center justify-center min-w-[18px] h-[18px] px-1",
        "rounded-full bg-primary-700 dark:bg-primary-800 text-white text-[10px] font-medium",
        "leading-none",
        className,
      )}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}
