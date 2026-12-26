import { test, expect } from "./fixtures/auth";

/**
 * The demo bar stays short on a phone and one row tall on a desktop, in each
 * of the six maintained languages.
 *
 * A phone shows the short notice (`demo.noticeShort`) and the invitation to
 * scan a product's barcode, the four actions — the inbox link, the label
 * sheet, "Start over", "Write to us" — and the link to the discussions, so at
 * 390 px the strip is short enough that the launcher's first row of tiles stays on an
 * 844 px screen. A desktop keeps the long sentence, the one about where the
 * demo's mail lands included, with the inbox link after it, all in one row as
 * tall as its buttons.
 *
 * The width of every label is per language — the German ones are the widest —
 * and a character count cannot say how far a translation wraps. Only the
 * rendered line count answers that, so this measures it in a browser at 360
 * and 390 px. The mocked status carries an inbox address, as a demo's always
 * does (DEMO_INBOX_URL); the link is checked too: a bar that said the sentence
 * without the way to the inbox would be half of what it owes.
 *
 * What the strip says is read back in the language under test: a notice still
 * showing the English catalog would otherwise be measured rather than
 * caught. The stack behind the test is not a demo stack and the interface
 * language the app applies is the account's own, so `init-status` and the user
 * payload are both answered from here — nothing the server keeps is touched,
 * unlike flipping `preferred_language` on the shared account.
 */

const LANGUAGES = [
  {
    code: "en",
    schedule: /every night/,
    warning: /real data/,
    inbox: /public inbox anyone can read/,
    short: /wiped nightly\. No real data/,
    scan: /product at hand\? scan its barcode with your phone/i,
    inboxLink: "Open the inbox",
    inboxLinkShort: "Public inbox",
    startOver: "Start over",
    writeToUs: "Write to us",
  },
  {
    code: "pl",
    schedule: /co noc/,
    warning: /prawdziwych danych/,
    inbox: /publicznej skrzynki/,
    short: /czyszczone co noc\. Bez prawdziwych danych/,
    scan: /masz produkt\? zeskanuj kod kreskowy telefonem/i,
    inboxLink: "Otwórz skrzynkę",
    inboxLinkShort: "Skrzynka publiczna",
    startOver: "Zacznij od nowa",
    writeToUs: "Napisz do nas",
  },
  {
    code: "de",
    schedule: /jede Nacht/,
    warning: /echten Daten/,
    inbox: /öffentlichen Postfach/,
    short: /jede Nacht gelöscht\. Keine echten Daten/,
    scan: /produkt zur hand\? barcode mit dem handy scannen/i,
    inboxLink: "Postfach öffnen",
    inboxLinkShort: "Öffentliches Postfach",
    startOver: "Neu beginnen",
    writeToUs: "Schreiben Sie uns",
  },
  {
    code: "fr",
    schedule: /chaque nuit/,
    warning: /vraies données/,
    inbox: /boîte publique/,
    short: /effacée chaque nuit\. Pas de vraies données/,
    scan: /scannez le code-barres du produit avec le mobile/i,
    inboxLink: "Ouvrir la boîte",
    inboxLinkShort: "Boîte publique",
    startOver: "Recommencer",
    writeToUs: "Écrivez-nous",
  },
  {
    code: "es",
    schedule: /cada noche/,
    warning: /datos reales/,
    inbox: /buzón público/,
    short: /borrada cada noche\. Sin datos reales/,
    scan: /producto a mano\? escanee su código de barras con el teléfono/i,
    inboxLink: "Abrir el buzón",
    inboxLinkShort: "Buzón público",
    startOver: "Empezar de nuevo",
    writeToUs: "Escríbanos",
  },
  {
    code: "pt",
    schedule: /toda noite/,
    warning: /dados reais/,
    inbox: /caixa de entrada pública/,
    short: /apagada toda noite\. Sem dados reais/,
    scan: /escaneie o código de barras do produto no celular/i,
    inboxLink: "Abrir a caixa de entrada",
    inboxLinkShort: "E-mails públicos",
    startOver: "Recomeçar",
    writeToUs: "Escreva para nós",
  },
];

const DEMO_INBOX_URL = "https://demo.test/mailpit/";
// A strip's height is the sum of its rows plus 4 px between them and 8 px of
// padding: a row with an action is 44 px on a phone (the touch target) and
// 32 px on a desktop, the sentence alone 16 px, a row of links 24 px. The
// notice carries the invitation to scan a product's barcode, so at 360 px it
// takes one line more than the demo's schedule alone did.
const VIEWPORTS = [
  // Four rows at 360 px: the sentence, the inbox link with the label sheet,
  // "Start over" with "Write to us", and the discussions. The sentence takes
  // three lines in German and Spanish, 180 px measured.
  { name: "a narrow phone", width: 360, height: 800, strip: 180, lines: 3 },
  // Three rows: the sentence on two lines, the inbox link with the label sheet
  // and "Start over", and "Write to us" with the discussions in a second row
  // of 44 px. English fits in 116 px, with the discussions alone in the last.
  { name: "a phone", width: 390, height: 844, strip: 136, lines: 2 },
  // One row of 32 px buttons. The notice keeps the long sentence, the
  // invitation to scan a product's barcode and the inbox sentence; the
  // Portuguese one wraps to three 16 px lines, so the strip is 56 px.
  { name: "a desktop", width: 1280, height: 800, strip: 56, lines: 3 },
];

for (const viewport of VIEWPORTS) {
  test.describe(`Demo notice on ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    for (const language of LANGUAGES) {
      test(`the ${language.code} notice stays within the budget`, async ({
        page,
        authenticatedPage,
      }) => {
        await page.context().route("**/api/v1/auth/init-status", (route) =>
          route.fulfill({
            json: {
              is_initialized: true,
              is_demo: true,
              demo_inbox_url: DEMO_INBOX_URL,
            },
          }),
        );
        await page.context().route("**/api/v1/auth/me", async (route) => {
          const response = await route.fetch();
          const user = await response.json();
          user.preferred_language = language.code;
          await route.fulfill({ response, json: user });
        });

        await page.goto("/");
        const notice = page.locator('div.sticky [role="status"]').first();

        const isPhone = viewport.width < 640;
        const strip = notice.locator("xpath=..");
        const inboxLink = notice.locator("xpath=following-sibling::a[1]");

        // The bar speaks the language under test, and says where the mail
        // lands only on a desktop: a phone keeps the short sentence and the
        // link's short name.
        if (isPhone) {
          await expect(notice).toContainText(language.short, {
            timeout: 15000,
          });
          await expect(inboxLink).toHaveText(language.inboxLinkShort);
        } else {
          await expect(notice).toContainText(language.schedule, {
            timeout: 15000,
          });
          await expect(notice).toContainText(language.warning, {
            timeout: 15000,
          });
          await expect(notice).toContainText(language.inbox, {
            timeout: 15000,
          });
          await expect(inboxLink).toHaveText(language.inboxLink);
        }
        // The demo tells a visitor a product already on the desk is scanned
        // with the phone, not only the printed label sheet.
        await expect(notice).toContainText(language.scan);
        // …and the way to the inbox, one unbroken link, on both.
        await expect(inboxLink).toHaveAttribute("href", DEMO_INBOX_URL);
        // Counted from the text's own line boxes: the link keeps a 24 px
        // target on a phone, which is taller than its 16 px line.
        const linkLines = await inboxLink.evaluate((element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          return new Set(
            Array.from(range.getClientRects()).map((rect) =>
              Math.round(rect.top),
            ),
          ).size;
        });
        expect(
          Math.round(linkLines),
          `${language.code} inbox link is split across lines`,
        ).toBe(1);

        const { lines, width, stripHeight, position } = await notice.evaluate(
          (element) => {
            const lineHeight = parseFloat(getComputedStyle(element).lineHeight);
            const strip = element.closest("div.sticky") as HTMLElement;
            return {
              lines: Math.round(
                element.getBoundingClientRect().height / lineHeight,
              ),
              width: window.innerWidth,
              stripHeight: strip.getBoundingClientRect().height,
              position: getComputedStyle(strip).position,
            };
          },
        );
        expect(width, "the viewport is what the test states").toBe(
          viewport.width,
        );

        expect(
          lines,
          `${language.code} notice wraps to ${lines} lines at ${width} px`,
        ).toBeLessThanOrEqual(viewport.lines);
        expect(
          stripHeight,
          `${language.code} strip is ${stripHeight} px tall at ${width} px`,
        ).toBeLessThanOrEqual(viewport.strip);
        // The way to write to us is a button one can see: a thumb's target under
        // a finger, no taller than a line of links with a mouse.
        const writeToUs = strip.getByRole("button", {
          name: language.writeToUs,
        });
        const { height: writeHeight } = (await writeToUs.boundingBox())!;
        const coarsePointer = await page.evaluate(
          () => matchMedia("(pointer: coarse)").matches,
        );
        expect(writeHeight).toBe(isPhone || coarsePointer ? 44 : 24);
        if (!isPhone) {
          // A desktop keeps the strip one row tall, under the bar as the page scrolls.
          expect(position).toBe("sticky");
          return;
        }
        // Every action stays within reach of a thumb: on screen, not cut off.
        for (const name of [
          language.startOver,
          language.writeToUs,
          inboxLink,
        ]) {
          const target =
            typeof name === "string"
              ? strip.getByRole("button", { name })
              : name;
          await expect(target).toBeInViewport({ ratio: 1 });
        }
        // It scrolls away with the page: it must not cover a camera
        // viewfinder or a focused field on the way down.
        expect(position).toBe("static");
      });
    }
  });
}
