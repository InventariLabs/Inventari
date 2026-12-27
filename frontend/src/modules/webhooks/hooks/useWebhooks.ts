import { keepPreviousData } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAppMutation } from "@/lib/api/mutationFactory";
import { webhooksApi } from "@/modules/webhooks/api/webhooks";
import { invalidation } from "@/lib/api/invalidation";
import type {
  WebhookEndpoint,
  WebhookEndpointCreateInput,
  WebhookEndpointUpdate,
  WebhookDeliveryList,
  WebhookAvailableEvent,
} from "@/modules/webhooks/types/webhooks";
import { queryKeys } from "@/hooks/queries/keys";
import { useModuleQuery } from "@/hooks/queries/useModuleQuery";

export function useWebhooks() {
  return useModuleQuery<WebhookEndpoint[]>("webhooks", {
    queryKey: queryKeys.webhooks.all,
    queryFn: () => webhooksApi.getAll(),
    // The card says whether a retry is running, which a cached answer cannot know.
    staleTime: 0,
  });
}

export function useWebhookAvailableEvents() {
  // The server writes the sentences in the request's language, so the language is in
  // the key and `useTranslation` subscribes to its change. The rest changes only when a
  // module is switched, and `invalidation.modules()` clears this root, so the answer
  // can stay fresh all session.
  const { i18n } = useTranslation();
  return useModuleQuery<WebhookAvailableEvent[]>("webhooks", {
    queryKey: queryKeys.webhooks.events(i18n.language),
    queryFn: () => webhooksApi.getAvailableEvents(),
    staleTime: Infinity,
  });
}

export function useWebhookDeliveries(
  webhookId: string,
  cursor: string | null = null,
  pageSize = 20,
) {
  return useModuleQuery<WebhookDeliveryList>("webhooks", {
    queryKey: queryKeys.webhooks.deliveries(webhookId, cursor),
    queryFn: () => webhooksApi.getDeliveries(webhookId, cursor, pageSize),
    placeholderData: keepPreviousData,
    // A failed test's toast sends the reader to this log, and a cached answer would
    // lack that very delivery. While paging, `keepPreviousData` shows the last page
    // until the new one arrives.
    staleTime: 0,
  });
}

export function useCreateWebhook() {
  return useAppMutation<WebhookEndpoint, WebhookEndpointCreateInput>(
    webhooksApi.create,
    (qc) => {
      invalidation.webhooks(qc);
    },
  );
}

export function useUpdateWebhook() {
  return useAppMutation<
    WebhookEndpoint,
    { id: string; data: WebhookEndpointUpdate }
  >(
    ({ id, data }) => webhooksApi.update(id, data),
    (qc) => {
      invalidation.webhooks(qc);
    },
  );
}

export function useDeleteWebhook() {
  return useAppMutation<void, string>(webhooksApi.delete, (qc) => {
    invalidation.webhooks(qc);
  });
}

export function useTestWebhook() {
  // A test is a delivery: it moves `last_status_code` and `consecutive_failures` on the
  // card.
  return useAppMutation(webhooksApi.test, (qc) => {
    invalidation.webhooks(qc);
  });
}

export function useReactivateWebhook() {
  return useAppMutation<WebhookEndpoint, string>(
    webhooksApi.reactivate,
    (qc) => {
      invalidation.webhooks(qc);
    },
  );
}
