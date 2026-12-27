import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import {
  Button,
  Card,
  copyTextOrExplain,
  useHasPermission,
  useModulePageHeader,
} from "@/module-sdk";

/** The path an MCP client posts to; the module serves it from its router. */
const ENDPOINT_PATH = "/api/v1/mcp-server/mcp";

/** The points after each slash but the two of "http://". */
const AFTER_PATH_SLASH = /(?<=[^:/]\/)/;

export default function IndexPage() {
  const { t } = useTranslation("mcp_server");
  const { setHeader } = useModulePageHeader();
  // A key is made on a settings screen gated by this permission. Offering
  // the link to an account that cannot open it sends the reader to a refusal
  // the page could have named instead.
  const canOpenApiKeys = useHasPermission("org:settings:write");
  // The allowed hosts are set on the module settings screen, which is an
  // administrator's (settingsAccess.ts): the same reasoning, another key.
  const canOpenModuleSettings = useHasPermission("admin:access");
  // A client is configured with a whole address, not a path: the reader
  // copies this line into a command that cannot infer the origin.
  const endpoint = `${window.location.origin}${ENDPOINT_PATH}`;

  useEffect(() => {
    // No subtitle: a phone hides it, so the one description is in the body.
    setHeader({ title: t("title") });
  }, [t, setHeader]);

  const copyEndpoint = async () => {
    if (await copyTextOrExplain(endpoint, t("common:copy.failed"))) {
      toast.success(t("endpoint.copied"));
    }
  };

  return (
    <div className="space-y-4 md:space-y-6">
      <p className="max-w-2xl text-sm text-muted-foreground">
        {t("description")}
      </p>

      <Card className="p-4">
        <p className="text-xs font-medium uppercase tracking-wide text-on-secondary">
          {t("endpoint.label")}
        </p>
        {/* Wraps after a slash, so a phone shows the whole address without
            cutting a word; the button copies it as one string. */}
        <code className="mt-1 block rounded-lg bg-surface-raised px-3 py-2 text-sm text-on">
          {endpoint.split(AFTER_PATH_SLASH).map((part, index) => (
            <span key={index} className="inline-block max-w-full">
              {part}
            </span>
          ))}
        </code>
        <Button
          variant="secondary"
          size="sm"
          className="mt-2"
          leftIcon={<Copy size={14} />}
          onClick={copyEndpoint}
        >
          {t("endpoint.copy")}
        </Button>
        <p className="mt-2 text-xs text-on-muted">{t("endpoint.hint")}</p>
        <p className="mt-1 text-xs text-on-muted">{t("endpoint.protocol")}</p>
      </Card>

      <Card className="p-4">
        <h2 className="text-sm font-semibold text-on">{t("connect.title")}</h2>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-on">
          <li>
            {canOpenApiKeys
              ? t("connect.createKey")
              : t("connect.createKeyNeedsAdmin")}
          </li>
          <li>{t("connect.pointClient")}</li>
          <li>
            {canOpenModuleSettings
              ? t("connect.allowHost")
              : t("connect.allowHostNeedsAdmin")}
          </li>
        </ol>
      </Card>

      <div className="flex flex-wrap gap-x-6 gap-y-2">
        {canOpenApiKeys && (
          <Link
            to="/settings/api-keys"
            className="text-sm font-medium text-primary-700 hover:underline"
          >
            {t("links.apiKeys")}
          </Link>
        )}
        {canOpenModuleSettings && (
          <Link
            to="/settings/modules/mcp_server"
            className="text-sm font-medium text-primary-700 hover:underline"
          >
            {t("settings.open")}
          </Link>
        )}
      </div>
    </div>
  );
}
