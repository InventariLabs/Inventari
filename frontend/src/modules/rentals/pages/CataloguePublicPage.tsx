import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ChevronLeft, Clock, Phone } from "lucide-react";

// A page without an account imports from the public SDK: `@/module-sdk` carries the
// whole application with it.
import {
  apiErrorStatus,
  Button,
  Card,
  categoryLabel,
  cn,
  extractApiError,
  Input,
  LoadingSpinner,
  NativeSelect,
  PUBLIC_LINK_HEADER,
  publicApi,
  PublicPageFailed,
  PublicPageFrame,
  queryKeys,
  Sheet,
  SheetBody,
  SheetHeader,
  UnknownPublicLink,
  usePublicLinkToken,
} from "@/module-public-sdk";

import { categoriesOf, categoryKey } from "../lib/categories";
import { RequestView } from "../components/customer/RequestView";
import { DetailsForm, newDetails } from "../components/customer/DetailsForm";
import { Availability, ThingPicture } from "../components/customer/ThingFacts";
import { ThingView } from "../components/customer/ThingView";
import { useEstimate } from "../components/customer/useEstimate";
import { TermsText } from "../components/TermsText";
import {
  basketLines,
  CATALOGUE_API,
  rememberedRequest,
  rememberRequest,
  REQUEST_PAGE,
  usePublicMoney,
  type Basket,
  type Catalogue,
  type Thing,
} from "../lib/customerPage";
import { addDays, longRange } from "../lib/days";

/** What a link to the organization's customer page opens. Declared in `../public.ts`. */
export default function CataloguePublicPage() {
  const { t } = useTranslation("rentals");
  const token = usePublicLinkToken();
  const catalogue = useQuery({
    queryKey: queryKeys.publicPage.read("rentals", token),
    queryFn: async () =>
      (
        await publicApi.get<Catalogue>(CATALOGUE_API, {
          headers: { [PUBLIC_LINK_HEADER]: token },
        })
      ).data,
    enabled: Boolean(token),
    retry: false,
  });

  // Only "not found" is a verdict on the link; anything else may pass.
  if (!token || apiErrorStatus(catalogue.error) === 404) {
    return <UnknownPublicLink />;
  }
  if (catalogue.isPending) return <LoadingSpinner fullScreen />;
  if (!catalogue.data) {
    return (
      <PublicPageFailed
        message={extractApiError(catalogue.error, t("public.loadFailed"))}
        onRetry={() => void catalogue.refetch()}
      />
    );
  }
  return <Shop token={token} catalogue={catalogue.data} />;
}

/**
 * Which screen is open, kept in the address so that the browser's "back" returns
 * to the list. The fragment holds the link's token and goes with every step.
 */
function useScreen() {
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const thing = params.get("thing");
  const step = params.get("step");
  useEffect(() => {
    window.scrollTo?.(0, 0);
  }, [location.search]);
  return {
    thing,
    step,
    open: (search: string) => navigate({ search, hash: location.hash }),
  };
}

function Shop({ token, catalogue }: { token: string; catalogue: Catalogue }) {
  const { t } = useTranslation("rentals");
  const screen = useScreen();
  const [basket, setBasket] = useState<Basket>(() => ({
    start: addDays(catalogue.today, 1),
    end: addDays(catalogue.today, 2),
    quantities: {},
  }));
  const [terms, setTerms] = useState(false);
  const [details, setDetails] = useState(newDetails);
  const navigate = useNavigate();
  const estimate = useEstimate(
    token,
    basket.start,
    basket.end,
    basketLines(basket),
  );
  const count = Object.values(basket.quantities).reduce((a, b) => a + b, 0);
  const onList = !screen.thing && !screen.step;

  const request = (
    <RequestView
      catalogue={catalogue}
      basket={basket}
      onBasket={setBasket}
      estimate={count ? estimate.data : undefined}
      error={estimate.error}
      onNext={
        screen.step === "details"
          ? undefined
          : () => screen.open("?step=details")
      }
    />
  );

  return (
    <PublicPageFrame
      owner={catalogue.owner}
      title={t("catalogue.subtitle")}
      aside={<Contact catalogue={catalogue} />}
      footer={
        <>
          <p className="m-0">{t("catalogue.footer")}</p>
          {catalogue.terms ? (
            <div>
              <Button
                type="button"
                variant="link"
                onClick={() => setTerms(true)}
              >
                {t("catalogue.terms")}
              </Button>
            </div>
          ) : null}
        </>
      }
    >
      {onList ? (
        <div
          className={cn(
            "grid grid-cols-1 items-start gap-4",
            count > 0 && "lg:grid-cols-[minmax(0,1fr)_24rem]",
          )}
        >
          <ThingList
            token={token}
            catalogue={catalogue}
            quantities={basket.quantities}
            onOpen={(id) => screen.open(`?thing=${id}`)}
          />
          {count > 0 ? <div className="hidden lg:block">{request}</div> : null}
        </div>
      ) : (
        <div className="mx-auto flex w-full max-w-xl flex-col gap-3">
          <div>
            <Button
              type="button"
              variant="ghost"
              onClick={() =>
                screen.open(screen.step === "details" ? "?step=request" : "")
              }
            >
              <ChevronLeft size={16} aria-hidden />
              {screen.step === "details"
                ? t("catalogue.yourRequest")
                : t("catalogue.allThings")}
            </Button>
          </div>
          {screen.thing ? (
            <ThingView
              key={screen.thing}
              token={token}
              thingId={screen.thing}
              catalogue={catalogue}
              basket={basket}
              onBasket={setBasket}
              onAdded={() => screen.open("")}
            />
          ) : null}
          {screen.step === "request" || (screen.step && !count)
            ? request
            : null}
          {screen.step === "details" && count ? (
            <DetailsForm
              token={token}
              catalogue={catalogue}
              basket={basket}
              estimate={estimate.data}
              details={details}
              onDetails={setDetails}
              onTerms={() => setTerms(true)}
              onSent={(sent) => {
                rememberRequest(token, sent);
                navigate(`${REQUEST_PAGE}#${sent}`);
              }}
            />
          ) : null}
        </div>
      )}
      {count > 0 && (onList || screen.thing) ? (
        <BasketBar
          catalogue={catalogue}
          basket={basket}
          count={count}
          total={estimate.data?.total}
          onOpen={() => screen.open("?step=request")}
        />
      ) : null}
      <Sheet
        open={terms}
        onClose={() => setTerms(false)}
        maxWidth="lg"
        aria-label={t("catalogue.terms")}
      >
        <SheetHeader
          title={t("catalogue.terms")}
          onClose={() => setTerms(false)}
        />
        <SheetBody className="p-5">
          <TermsText html={catalogue.terms} />
        </SheetBody>
      </Sheet>
    </PublicPageFrame>
  );
}

function Contact({ catalogue }: { catalogue: Catalogue }) {
  if (!catalogue.phone && !catalogue.opening_hours) return null;
  return (
    <div className="flex flex-col gap-1 text-sm lg:items-end">
      {catalogue.opening_hours ? (
        <p className="m-0 flex items-start gap-2 text-on-secondary">
          <Clock size={16} aria-hidden className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">{catalogue.opening_hours}</span>
        </p>
      ) : null}
      {catalogue.phone ? (
        <a
          href={`tel:${catalogue.phone.replace(/\s/g, "")}`}
          className="flex min-h-touch items-center gap-2 font-semibold text-on-primary"
        >
          <Phone size={16} aria-hidden />
          {catalogue.phone}
        </a>
      ) : null}
    </div>
  );
}

/** How many cards are drawn before "show more". */
const PAGE = 24;

function ThingList({
  token,
  catalogue,
  quantities,
  onOpen,
}: {
  token: string;
  catalogue: Catalogue;
  quantities: Record<string, number>;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation(["rentals", "categories", "common"]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [shown, setShown] = useState(PAGE);
  const sent = rememberedRequest(token);
  const categories = categoriesOf(catalogue.things, (code, name) =>
    categoryLabel(t, code, name),
  );
  const wanted = search.trim().toLocaleLowerCase();
  const found = catalogue.things.filter(
    (thing) =>
      (!category || categoryKey(thing) === category) &&
      thing.name.toLocaleLowerCase().includes(wanted),
  );
  const allLent =
    catalogue.things.length > 0 &&
    catalogue.things.every((thing) => thing.free_today === 0);
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {sent ? (
        <p className="m-0 text-sm">
          <Link
            to={`${REQUEST_PAGE}#${sent}`}
            className="text-on-primary underline"
          >
            {t("catalogue.sentBefore")}
          </Link>
        </p>
      ) : null}
      {allLent ? (
        <p className="m-0 rounded-lg bg-amber-100 p-3 text-sm text-on-warning">
          {t("catalogue.allLent")}
        </p>
      ) : null}
      {catalogue.things.length ? (
        <div className="flex flex-wrap items-end gap-3">
          <Input
            label={t("catalogue.search")}
            type="search"
            wrapperClassName="min-w-48 flex-1"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {categories.size > 1 ? (
            <NativeSelect
              label={t("catalogue.category")}
              wrapperClassName="w-full sm:w-56"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            >
              <option value="">
                {t("catalogue.allCategories", {
                  total: catalogue.things.length,
                })}
              </option>
              {[...categories].map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </NativeSelect>
          ) : null}
        </div>
      ) : null}
      {found.length ? (
        <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-2 xl:grid-cols-3">
          {found.slice(0, shown).map((thing) => (
            <ThingCard
              key={thing.id}
              thing={thing}
              catalogue={catalogue}
              asked={quantities[thing.id]}
              onOpen={() => onOpen(thing.id)}
            />
          ))}
        </ul>
      ) : (
        <p className="m-0 text-sm text-on-secondary">
          {t("catalogue.nothingFound")}
        </p>
      )}
      {found.length > shown ? (
        <Button
          type="button"
          variant="outline"
          onClick={() => setShown(shown + PAGE)}
        >
          {t("catalogue.showMore")}
        </Button>
      ) : null}
    </div>
  );
}

function ThingCard({
  thing,
  catalogue,
  asked,
  onOpen,
}: {
  thing: Thing;
  catalogue: Catalogue;
  asked: number | undefined;
  onOpen: () => void;
}) {
  const { t } = useTranslation("rentals");
  const money = usePublicMoney(catalogue.currency);
  return (
    <li className="min-w-0">
      <Card className="flex h-full gap-3 p-3 sm:flex-col">
        <ThingPicture
          url={thing.picture_url}
          className="h-20 w-20 sm:h-32 sm:w-full"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="m-0 break-words text-sm font-semibold text-on">
            {thing.name}
          </h2>
          <div className="mt-auto flex flex-col gap-1">
            {thing.price_from == null ? null : (
              <p className="m-0 text-sm font-semibold text-on">
                {t("catalogue.from", { amount: money(thing.price_from) })}
              </p>
            )}
            <Availability thing={thing} />
            <Button
              type="button"
              variant="outline"
              className="w-full"
              aria-label={t("catalogue.openNamed", { name: thing.name })}
              onClick={onOpen}
            >
              {asked
                ? t("catalogue.inRequest", { quantity: asked })
                : catalogue.show_prices && !thing.priced
                  ? t("catalogue.borrow")
                  : catalogue.show_prices
                    ? t("catalogue.daysAndPrice")
                    : t("catalogue.days")}
            </Button>
          </div>
        </div>
      </Card>
    </li>
  );
}

/** A phone's line at the foot: what is in the request, and the way to it. */
function BasketBar({
  catalogue,
  basket,
  count,
  total,
  onOpen,
}: {
  catalogue: Catalogue;
  basket: Basket;
  count: number;
  total: string | null | undefined;
  onOpen: () => void;
}) {
  const { t, i18n } = useTranslation("rentals");
  const money = usePublicMoney(catalogue.currency);
  return (
    <div className="sticky bottom-0 -mx-4 flex items-center justify-between gap-3 border-t border-border bg-surface-card p-3 lg:hidden">
      <div className="min-w-0 text-sm text-on">
        <p className="m-0 font-semibold">
          {t("catalogue.things", { count })}
          {catalogue.show_prices && total != null ? ` · ${money(total)}` : ""}
        </p>
        <p className="m-0 text-on-muted">
          {longRange(basket.start, basket.end, i18n.language)}
        </p>
      </div>
      <Button type="button" variant="primary" onClick={onOpen}>
        {t("catalogue.yourRequest")}
      </Button>
    </div>
  );
}
