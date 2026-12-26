import { keepPreviousData, type QueryClient } from "@tanstack/react-query";

import { useAppMutation, useModuleQuery } from "@/module-sdk";

import {
  orderLinkApi,
  type LinkListParams,
  type OrderLinkSettings,
} from "../api/orderLink";
import { queryKeys } from "../queryKeys";

const MODULE = "order_link";

function invalidateOrderLink(client: QueryClient) {
  void client.invalidateQueries({ queryKey: queryKeys.order_link.all });
}

export function useLinks(params: LinkListParams) {
  return useModuleQuery(MODULE, {
    queryKey: queryKeys.order_link.links({ ...params }),
    queryFn: () => orderLinkApi.links(params),
    placeholderData: keepPreviousData,
  });
}

export function usePartnerLink(partnerId: string) {
  return useModuleQuery(MODULE, {
    queryKey: queryKeys.order_link.partner(partnerId),
    queryFn: () => orderLinkApi.partner(partnerId),
    extraEnabled: Boolean(partnerId),
    // Prices are set in Sales, whose changes do not reach this key.
    staleTime: 0,
  });
}

export function useIssueLink(partnerId: string) {
  return useAppMutation(
    (send: boolean) => orderLinkApi.issue(partnerId, send),
    invalidateOrderLink,
  );
}

export function useCopyLink(partnerId: string) {
  return useAppMutation(
    () => orderLinkApi.copy(partnerId),
    invalidateOrderLink,
  );
}

export function useSendLink(partnerId: string) {
  return useAppMutation(
    () => orderLinkApi.send(partnerId),
    invalidateOrderLink,
  );
}

export function useSwitchLinkOff(partnerId: string) {
  return useAppMutation(
    () => orderLinkApi.switchOff(partnerId),
    invalidateOrderLink,
  );
}

export function useOrderLinkSettings() {
  return useModuleQuery(MODULE, {
    queryKey: queryKeys.order_link.settings(),
    queryFn: orderLinkApi.settings,
  });
}

export function useSaveOrderLinkSettings() {
  return useAppMutation(
    (settings: OrderLinkSettings) => orderLinkApi.saveSettings(settings),
    invalidateOrderLink,
  );
}
