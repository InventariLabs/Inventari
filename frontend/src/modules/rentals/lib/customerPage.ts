/**
 * What the public pages of the customer page share. They run without an account,
 * so nothing here comes from the application.
 */
import { useTranslation } from "react-i18next";

import type { components } from "@/module-public-sdk";

export type Catalogue = components["schemas"]["PublicCatalogue"];
export type Thing = components["schemas"]["PublicThing"];
export type ThingDetail = components["schemas"]["PublicThingDetail"];
export type Estimate = components["schemas"]["Estimate"];
export type PublicRequest = components["schemas"]["PublicRequest"];

export const CATALOGUE_API = "/public/rentals/catalogue";
export const REQUEST_API = "/public/rentals/request";
export const REQUEST_PAGE = "/public/rentals/request";

/** The days asked for, and how many of each thing. */
export interface Basket {
  start: string;
  end: string;
  quantities: Record<string, number>;
}

/** An amount in the organization's currency, written for the reader. */
export function usePublicMoney(currency: string | null | undefined) {
  const { i18n } = useTranslation("rentals");
  return (value: string | number) =>
    new Intl.NumberFormat(
      i18n.language,
      currency ? { style: "currency", currency } : { minimumFractionDigits: 2 },
    ).format(Number(value));
}

export function basketLines(basket: Basket) {
  return Object.entries(basket.quantities).map(([thing_id, quantity]) => ({
    thing_id,
    quantity,
  }));
}

/** A random UUID; `crypto.randomUUID` needs HTTPS and this does not. */
export function newSubmissionId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const SENT_KEY = "rentals-request:";

/** Keeps the address of a sent request on this device, where storage allows. */
export function rememberRequest(catalogueToken: string, requestToken: string) {
  try {
    localStorage.setItem(SENT_KEY + catalogueToken, requestToken);
  } catch {
    // A browser that refuses storage still shows the request now.
  }
}

export function rememberedRequest(catalogueToken: string): string | null {
  try {
    return localStorage.getItem(SENT_KEY + catalogueToken);
  } catch {
    return null;
  }
}
