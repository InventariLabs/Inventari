import { buttonVariants } from "@/components/ui/Button";
import { cn } from "@/lib/utils";

import { resolveLang, type Language } from "./languages";

/**
 * The words for the one screen that cannot come from a catalog: the one shown
 * because no catalog arrived.
 *
 * They live in code for that reason alone, and in every language the
 * application ships — the `Language` key makes a language added to the list
 * fail to compile until it has them. The button repeats `errors.reloadPage`
 * from each language's `common` catalog, so the reader meets the same words
 * for the same act.
 */
const WORDS: Record<Language, { message: string; reload: string }> = {
  en: {
    message:
      "Part of the application did not load. Check your connection and reload the page.",
    reload: "Reload Page",
  },
  pl: {
    message:
      "Część aplikacji nie wczytała się. Sprawdź połączenie i odśwież stronę.",
    reload: "Odśwież stronę",
  },
  de: {
    message:
      "Ein Teil der Anwendung wurde nicht geladen. Prüfen Sie Ihre Verbindung und laden Sie die Seite neu.",
    reload: "Seite neu laden",
  },
  fr: {
    message:
      "Une partie de l'application ne s'est pas chargée. Vérifiez votre connexion, puis rechargez la page.",
    reload: "Recharger la page",
  },
  es: {
    message:
      "Una parte de la aplicación no se ha cargado. Compruebe su conexión y recargue la página.",
    reload: "Recargar página",
  },
  pt: {
    message:
      "Parte do aplicativo não foi carregada. Verifique sua conexão e recarregue a página.",
    reload: "Recarregar página",
  },
};

/**
 * Put the page's boot screen in place of the application, saying that it did
 * not load and offering the reload that fetches it again.
 *
 * Plain DOM rather than React: nothing here needs a catalog, a router or a
 * store, and the screen stands in the `.boot` layout `index.html` already
 * styles for the moment before the application speaks.
 */
export function showCatalogUnavailable(
  root: HTMLElement,
  language: string,
  reload: () => void = () => window.location.reload(),
): void {
  const words = WORDS[resolveLang(language)];

  const message = document.createElement("p");
  message.setAttribute("role", "alert");
  message.className =
    "max-w-sm px-6 text-center font-sans text-base font-normal text-on";
  message.textContent = words.message;

  const button = document.createElement("button");
  button.type = "button";
  button.className = cn(buttonVariants({ size: "lg" }), "font-sans");
  button.textContent = words.reload;
  button.addEventListener("click", reload);

  const screen = document.createElement("div");
  screen.className = "boot";
  screen.append(message, button);
  root.replaceChildren(screen);
}
