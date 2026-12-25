import type { Locator, Page } from "@playwright/test";
import { expect } from "./measured-expect";

/**
 * Opens a product's card from its row in the desktop list, where the name is
 * a link and a plain click opens the card (UI_GUIDELINES §4.5).
 */
export async function openProductCard(
  page: Page,
  name: string,
): Promise<Locator> {
  await page
    .getByTestId("item-row")
    .filter({ hasText: name })
    .getByRole("link", { name, exact: true })
    .click();
  const card = page.getByRole("dialog", { name, exact: true });
  await expect(card).toBeVisible({ timeout: 10000 });
  return card;
}
