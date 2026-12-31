import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { addDays, format } from "date-fns";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { QueryError } from "@/components/ui/QueryResult";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { queryKeys } from "@/hooks/queries/keys";
import { PHONE_QUERY, useLocationOffer, useMediaQuery } from "@/module-sdk";
import { makerProductsApi } from "@/modules/maker/api/products";
import { ProductSearchInput } from "@/modules/maker/components/ProductSearchInput";
import { StartView } from "@/modules/maker/components/StartView";
import { useProductionOrder } from "@/modules/maker/hooks/useProduction";
import {
  useStartForm,
  type StartRequest,
} from "@/modules/maker/hooks/useStartForm";
import { OUTPUT_LOCATION_SCOPE } from "@/modules/maker/lib/outputLocationScope";
import { referenceOf } from "@/modules/maker/lib/madeAgain";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/** A run made again: what it put in, or else the quantity it was sized by. */
function againRequest(order: ProductionOrder): StartRequest {
  const like = referenceOf(order);
  return {
    output_template_id: order.output_template_id,
    name: order.output_template_name ?? "",
    recipe_id: order.recipe_id ?? null,
    ...(like ? { like } : { quantity: String(Number(order.planned_qty)) }),
  };
}

/**
 * What the address asks for: a product (with its recipe and a quantity), a
 * finished run to make again (`again`), or nothing yet. `plan` proposes
 * tomorrow, so the run is kept as a plan.
 */
function useStartRequest() {
  const [params] = useSearchParams();
  const againId = params.get("again") ?? undefined;
  const productId = params.get("product") ?? undefined;
  const again = useProductionOrder(againId);
  const product = useQuery({
    queryKey: queryKeys.maker.product(productId ?? ""),
    queryFn: () => makerProductsApi.get(productId as string),
    enabled: !!productId && !againId,
  });
  const source = againId ? again : product;
  let request: StartRequest | null = null;
  if (again.data) {
    request = againRequest(again.data);
  } else if (product.data) {
    request = {
      output_template_id: product.data.product_template_id,
      name: product.data.name,
      recipe_id: params.get("recipe"),
      quantity: params.get("quantity") ?? undefined,
    };
  }
  if (request && params.get("plan")) {
    request.day = format(addDays(new Date(), 1), "yyyy-MM-dd");
  }
  return {
    request,
    asked: !!(againId || productId),
    error: source.error,
    refetch: source.refetch,
  };
}

/** The first step for one product. */
function StartRun({ request }: { request: StartRequest }) {
  const { t } = useTranslation("maker");
  // What may hold stock, never a place a module owns.
  const locations = useLocationOffer(OUTPUT_LOCATION_SCOPE);
  const form = useStartForm(request, locations);
  if (!form.ready) return <Loading label={t("detail.loading")} />;
  return <StartView form={form} locations={locations} />;
}

function Loading({ label }: { label: string }) {
  return (
    <div
      className="flex flex-col items-center justify-center py-16"
      role="status"
    >
      <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent-600 mb-4" />
      <p className="text-sm text-on-muted">{label}</p>
    </div>
  );
}

/**
 * Making something, from its first question. Every way into a new run opens
 * this page; saving it goes on to the run's own page.
 */
export default function ProductionStartPage() {
  const { t } = useTranslation("maker");
  const navigate = useNavigate();
  const { key } = useLocation();
  const [, setParams] = useSearchParams();
  const { setHeader } = useModulePageHeader();
  const isPhone = useMediaQuery(PHONE_QUERY);
  const canWrite = useCanWrite("maker");
  const { request, asked, error, refetch } = useStartRequest();
  const name = request?.name;

  useEffect(() => {
    setHeader({
      title: name || t("start.title"),
      backTo: "/maker/production",
      actions: isPhone ? undefined : (
        <Button
          variant="ghost"
          // Back to the screen that opened the page, where there is one.
          onClick={() =>
            key === "default" ? navigate("/maker/production") : navigate(-1)
          }
        >
          {t("common:actions.cancel")}
        </Button>
      ),
    });
  }, [name, t, setHeader, isPhone, key, navigate]);

  if (!canWrite) return <ReadOnlyNotice module="maker" />;
  if (error) return <QueryError error={error} onRetry={() => void refetch()} />;
  if (request) {
    return <StartRun key={request.output_template_id} request={request} />;
  }
  if (asked) return <Loading label={t("detail.loading")} />;
  return (
    <Card className="max-w-xl p-4 md:p-6">
      <ProductSearchInput
        label={t("start.whatMaking")}
        testId="maker-create-search"
        formulaBadge
        onSelect={(picked) =>
          setParams((now) => {
            now.set("product", picked.product_template_id);
            return now;
          })
        }
      />
    </Card>
  );
}
