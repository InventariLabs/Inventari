import { fireEvent, getByRole, queryByTestId } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { showCatalogUnavailable } from "./catalogUnavailable";

function bootRoot(): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML =
    '<div class="boot" data-testid="app-loading" role="status"><i></i>Inventari</div>';
  return root;
}

describe("the screen a page shows when no catalog arrived", () => {
  afterEach(() => {
    document.documentElement.lang = "en";
  });

  it("replaces the boot spinner with a sentence in the reader's language", () => {
    const root = bootRoot();

    showCatalogUnavailable(root, "pl", vi.fn());

    expect(queryByTestId(root, "app-loading")).toBeNull();
    expect(getByRole(root, "alert")).toHaveTextContent(
      "Część aplikacji nie wczytała się. Sprawdź połączenie i odśwież stronę.",
    );
  });

  it("names the language it speaks on the page", () => {
    showCatalogUnavailable(bootRoot(), "pl-PL", vi.fn());

    expect(document.documentElement.lang).toBe("pl");
  });

  it("reloads the page when asked to", () => {
    const root = bootRoot();
    const reload = vi.fn();

    showCatalogUnavailable(root, "de", reload);
    fireEvent.click(getByRole(root, "button", { name: "Seite neu laden" }));

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("speaks English to a language the application does not ship", () => {
    const root = bootRoot();

    showCatalogUnavailable(root, "it-IT", vi.fn());

    expect(getByRole(root, "alert")).toHaveTextContent(
      "Part of the application did not load.",
    );
    expect(getByRole(root, "button", { name: "Reload Page" })).toBeTruthy();
  });
});
