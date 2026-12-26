import { buttonVariants } from "@/components/ui/Button";

import { resolveLang, type Language } from "./languages";

/**
 * The words for the screen shown because no catalog arrived, which therefore
 * cannot come from one. The `Language` key makes a new language fail to compile
 * until it has them; the button repeats `errors.reloadPage` of each language's
 * `common` catalog.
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
  ru: {
    message:
      "Часть приложения не загрузилась. Проверьте подключение и перезагрузите страницу.",
    reload: "Перезагрузить страницу",
  },
};

/**
 * Put a screen in place of the application, saying that it did not load and
 * offering a reload.
 *
 * Plain DOM: nothing here may need a catalog, a router or a store. The colours
 * come from the theme the reader chose (the `.dark` class the theme store sets
 * on import), not from `.boot` of `index.html`, which follows the system's
 * scheme and could put dark text on dark.
 */
export function showCatalogUnavailable(
  root: HTMLElement,
  language: string,
  reload: () => void = () => window.location.reload(),
): void {
  const lang = resolveLang(language);
  const words = WORDS[lang];

  const message = document.createElement("p");
  message.setAttribute("role", "alert");
  message.className = "max-w-sm px-6 text-center text-base";
  message.textContent = words.message;

  const button = document.createElement("button");
  button.type = "button";
  button.className = buttonVariants({ size: "lg" });
  button.textContent = words.reload;
  button.addEventListener("click", reload);

  const screen = document.createElement("div");
  screen.className =
    "fixed inset-0 flex flex-col items-center justify-center gap-4 bg-surface text-on";
  screen.append(message, button);
  root.ownerDocument.documentElement.lang = lang;
  root.replaceChildren(screen);
}
