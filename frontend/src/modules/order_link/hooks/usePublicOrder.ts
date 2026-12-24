import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import {
  apiErrorStatus,
  downloadBlob,
  extractApiError,
  queryKeys,
  useAppMutation,
} from "@/module-public-sdk";

import { publicOrderApi, type OrderToSend } from "../api/publicOrder";
import type { WantedLine } from "../lib/wanted";

export function usePublicPage(token: string) {
  return useQuery({
    queryKey: queryKeys.publicPage.read("order_link", token),
    queryFn: () => publicOrderApi.page(token),
    enabled: Boolean(token),
    retry: false,
  });
}

/** The server's prices for the lines typed; `wanted` is them as JSON. */
export function useBasket(token: string, wanted: string) {
  return useQuery({
    queryKey: [
      ...queryKeys.publicPage.read("order_link", token),
      "basket",
      wanted,
    ],
    queryFn: () =>
      publicOrderApi.basket(token, JSON.parse(wanted) as WantedLine[]),
    enabled: wanted !== "[]",
    placeholderData: keepPreviousData,
    retry: false,
  });
}

/** The sentence a refused request is answered with on the customer's page. */
export function useRefusalText() {
  const { t } = useTranslation("order_link");
  return (error: unknown) => {
    if (!error) return null;
    // The limiter's answer is not written for a customer.
    if (apiErrorStatus(error) === 429) return t("public.tooFast");
    return extractApiError(error, t("public.failed"));
  };
}

// The page reports every refusal beside what was pressed, so none is a toast.
export function useSendOrder(
  token: string,
  // Runs even when what sent the order is gone by the time it arrives.
  delivered: (order: OrderToSend) => void,
) {
  return useAppMutation(
    (order: OrderToSend) => publicOrderApi.send(token, order),
    (client, _sent, order) => {
      delivered(order);
      void client.invalidateQueries({
        queryKey: queryKeys.publicPage.read("order_link", token),
      });
    },
    { silentError: true },
  );
}

export function useWithdrawOrder(token: string) {
  return useAppMutation(
    (orderId: string) => publicOrderApi.withdraw(token, orderId),
    (client) =>
      void client.invalidateQueries({
        queryKey: queryKeys.publicPage.read("order_link", token),
      }),
    { silentError: true },
  );
}

/** Fetches a document with the token in its header and saves it as a file. */
export function useDownload(token: string, orderId: string) {
  return useAppMutation(
    ({ path }: { path: string; filename: string }) =>
      publicOrderApi.document(token, orderId, path),
    (_client, pdf, { filename }) => downloadBlob(pdf, filename),
    { silentError: true },
  );
}

export function useResendLink(token: string) {
  return useAppMutation(
    () => publicOrderApi.resend(token),
    () => {},
    { silentError: true },
  );
}
