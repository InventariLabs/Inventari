import { useTranslation } from "react-i18next";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { copyTextOrExplain } from "@/lib/clipboard";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { QueryFailure } from "@/components/ui/QueryResult";
import { Disclosure } from "@/modules/shared/components/Disclosure";
import { useApiKeyCapabilities } from "../hooks/useApiKeys";
import ApiKeyPermissionList from "./ApiKeyPermissionList";

/**
 * How a key's permissions are chosen, what no key may hold, and how to send one.
 *
 * Everything is read from `/api-keys/capabilities`, which reports the constants the
 * authentication path uses; a sentence typed here would drift. A failed read says so
 * and offers a retry, since an empty space would read as "nothing to say".
 */
export default function ApiKeyCapabilitiesCard() {
  const { t } = useTranslation("api_keys");
  const {
    data: capabilities,
    error,
    isError,
    refetch,
  } = useApiKeyCapabilities();

  if (isError) {
    return (
      <Card>
        <QueryFailure
          error={error}
          onRetry={() => void refetch()}
          message={t("capabilities.loadFailed")}
        />
      </Card>
    );
  }
  if (!capabilities) return null;

  const example = [
    "curl -H '",
    capabilities.header,
    ": inv_live_…' \\\n  ",
    window.location.origin,
    "/api/v1/items",
  ].join("");

  const copyExample = async () => {
    if (await copyTextOrExplain(example, t("common:copy.failed"))) {
      toast.success(t("usage.copied"));
    }
  };

  return (
    // Folded: whoever came for a key, to revoke it say, reaches the list without
    // scrolling past the explanation.
    <div className="rounded-xl bg-surface-card">
      <Disclosure title={t("capabilities.title")}>
        <p className="text-xs text-on-muted">{t("capabilities.intro")}</p>

        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-on">
            {t("capabilities.withheldTitle")}
          </h2>
          <ApiKeyPermissionList
            permissions={capabilities.withheld_permissions}
            catalog={capabilities.catalog}
            withheld
          />
          {capabilities.admin_areas_blocked && (
            <p className="text-xs text-on-muted">
              {t("capabilities.adminBlocked")}
            </p>
          )}
        </div>

        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-on">{t("usage.title")}</h2>
          <p className="text-xs text-on-muted">
            {t("usage.hint", { header: capabilities.header })}
          </p>
          <pre className="text-xs bg-surface-raised rounded-lg p-3 overflow-x-auto font-mono text-on-secondary whitespace-pre">
            {example}
          </pre>
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<Copy size={14} />}
            onClick={copyExample}
          >
            {t("usage.copy")}
          </Button>
        </div>
      </Disclosure>
    </div>
  );
}
