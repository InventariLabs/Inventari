import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Package } from "lucide-react";
import { toast } from "sonner";

import {
  Button,
  buttonVariants,
  Card,
  Checkbox,
  EmptyState,
  Input,
  NativeSelect,
  PhoneList,
  PhoneListRow,
  PublicLinkCard,
  QueryResult,
  ReadOnlyNotice,
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
  Switch,
  Table,
  TableOrCards,
  Textarea,
  Th,
  useCanWrite,
  useFormGuard,
  useHasPermission,
  useModulePageHeader,
} from "@/module-sdk";

import { categoriesOf, categoryKey } from "../lib/categories";
import type { CatalogueRow, CatalogueSettings } from "../api/customerPage";
import {
  useCatalogueSettings,
  useCatalogueThings,
  useSaveCatalogueSettings,
  useUpdateCatalogueThings,
} from "../hooks/useCustomerPage";
import { useMoney } from "../lib/money";

const LINK = "/rentals/catalogue/public-link";

/** What the organization offers on its page for customers, and the link to it. */
export default function CustomerPagePage() {
  const { t } = useTranslation("rentals");
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("rentals");
  const canManage = useHasPermission("rentals:manage");
  const settings = useCatalogueSettings();

  useEffect(() => {
    setHeader({
      title: t("customerPage.title"),
      backTo: "/rentals/requests",
    });
  }, [setHeader, t]);

  return (
    <div className="space-y-4 md:space-y-6">
      <ReadOnlyNotice module="rentals" right="manage" />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <div className="flex flex-col gap-4">
          <PublicLinkCard endpoint={LINK} canWrite={canWrite} />
          <QueryResult query={settings}>
            {(saved) => <SettingsForm saved={saved} canManage={canManage} />}
          </QueryResult>
        </div>
        <Things canWrite={canWrite} />
      </div>
    </div>
  );
}

/** The settings as typed: an emptied field and one never filled are the same. */
function written(settings: CatalogueSettings): string {
  return JSON.stringify([
    settings.show_prices,
    settings.delivery_offered,
    settings.phone ?? "",
    settings.opening_hours ?? "",
  ]);
}

function SettingsForm({
  saved,
  canManage,
}: {
  saved: CatalogueSettings;
  canManage: boolean;
}) {
  const { t } = useTranslation("rentals");
  const save = useSaveCatalogueSettings();
  const [form, setForm] = useState(saved);
  const set = (change: Partial<CatalogueSettings>) =>
    setForm((before) => ({ ...before, ...change }));
  useFormGuard(written(form) !== written(saved), t("customerPage.title"));
  return (
    <Card className="p-4">
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate(form, {
            onSuccess: (stored) => {
              setForm(stored);
              toast.success(t("customerPage.saved"));
            },
          });
        }}
      >
        <Checkbox
          label={t("customerPage.showPrices")}
          checked={form.show_prices}
          disabled={!canManage}
          onChange={(event) => set({ show_prices: event.target.checked })}
        />
        <Checkbox
          label={t("customerPage.delivery")}
          checked={form.delivery_offered}
          disabled={!canManage}
          onChange={(event) => set({ delivery_offered: event.target.checked })}
        />
        <Input
          label={t("customerPage.phone")}
          type="tel"
          maxLength={50}
          disabled={!canManage}
          value={form.phone ?? ""}
          onChange={(event) => set({ phone: event.target.value })}
        />
        <Input
          label={t("customerPage.hours")}
          maxLength={200}
          disabled={!canManage}
          value={form.opening_hours ?? ""}
          onChange={(event) => set({ opening_hours: event.target.value })}
        />
        <p className="m-0 text-sm text-on-secondary">
          {t("customerPage.sources")}{" "}
          <Link to="/rentals/settings" className="text-on-primary underline">
            {t("customerPage.sourcesLink")}
          </Link>
        </p>
        {canManage ? (
          <div className="flex justify-end">
            <Button type="submit" variant="primary" isLoading={save.isPending}>
              {t("customerPage.save")}
            </Button>
          </div>
        ) : null}
      </form>
    </Card>
  );
}

interface RowProps {
  row: CatalogueRow;
  currency: string | null | undefined;
  canWrite: boolean;
  onShown: (shown: boolean) => void;
  onDescribe: () => void;
}

function Things({ canWrite }: { canWrite: boolean }) {
  const { t } = useTranslation(["rentals", "common"]);
  const things = useCatalogueThings();
  const update = useUpdateCatalogueThings();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [describing, setDescribing] = useState<CatalogueRow | null>(null);

  return (
    <QueryResult query={things}>
      {({ things: rows, currency }) => {
        if (!rows.length) {
          return (
            <EmptyState
              variant="compact"
              icon={Package}
              title={t("customerPage.empty")}
              description={t("customerPage.emptyHint")}
            />
          );
        }
        const categories = categoriesOf(rows, t);
        const wanted = search.trim().toLocaleLowerCase();
        const listed = rows.filter(
          (row) =>
            (!category || categoryKey(row) === category) &&
            row.name.toLocaleLowerCase().includes(wanted),
        );
        const hidden = listed.filter((row) => !row.shown);
        const rowProps = (row: CatalogueRow): RowProps => ({
          row,
          currency,
          canWrite,
          onShown: (shown) => update.mutate({ keys: [row.key], shown }),
          onDescribe: () => setDescribing(row),
        });
        return (
          <section className="flex min-w-0 flex-col gap-3">
            <div className="flex flex-wrap items-end gap-3">
              <Input
                label={t("customerPage.search")}
                type="search"
                wrapperClassName="min-w-48 flex-1"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <NativeSelect
                label={t("customerPage.category")}
                wrapperClassName="w-full sm:w-56"
                value={category}
                onChange={(event) => setCategory(event.target.value)}
              >
                <option value="">{t("customerPage.allCategories")}</option>
                {[...categories].map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </NativeSelect>
              {canWrite ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={!hidden.length}
                  isLoading={update.isPending}
                  onClick={() =>
                    update.mutate({
                      keys: hidden.map((row) => row.key),
                      shown: true,
                    })
                  }
                >
                  {t("customerPage.showAll")}
                </Button>
              ) : null}
            </div>
            <p className="m-0 text-sm text-on-secondary">
              {t("customerPage.onPage", {
                shown: rows.filter((row) => row.shown).length,
                total: rows.length,
              })}
            </p>
            <TableOrCards
              below="xl"
              table={
                <div className="relative overflow-x-auto rounded-xl border border-border bg-surface-card">
                  <Table caption={t("customerPage.things")}>
                    <thead>
                      <tr>
                        <Th>{t("customerPage.column.shown")}</Th>
                        <Th>{t("customerPage.column.picture")}</Th>
                        <Th>{t("customerPage.column.thing")}</Th>
                        <Th>{t("customerPage.column.category")}</Th>
                        <Th className="text-right">
                          {t("customerPage.column.units")}
                        </Th>
                        <Th>{t("customerPage.column.price")}</Th>
                        <Th>{t("customerPage.column.description")}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {listed.map((row) => (
                        <ThingRow
                          key={row.key}
                          category={categories.get(categoryKey(row))}
                          {...rowProps(row)}
                        />
                      ))}
                    </tbody>
                  </Table>
                </div>
              }
              cards={
                <PhoneList>
                  {listed.map((row) => (
                    <ThingCard key={row.key} {...rowProps(row)} />
                  ))}
                </PhoneList>
              }
            />
            {describing ? (
              <DescriptionSheet
                row={describing}
                canWrite={canWrite}
                onClose={() => setDescribing(null)}
              />
            ) : null}
          </section>
        );
      }}
    </QueryResult>
  );
}

function usePriceText() {
  const { t } = useTranslation("rentals");
  const money = useMoney();
  return (row: CatalogueRow, currency: string | null | undefined) =>
    row.price_from == null
      ? t("customerPage.noPrice")
      : t("customerPage.from", { amount: money(row.price_from, currency) });
}

/** The thing's picture, or where one is added. */
function Picture({ row, canWrite }: { row: CatalogueRow; canWrite: boolean }) {
  const { t } = useTranslation("rentals");
  if (row.image_url) {
    return (
      <img
        src={row.image_url}
        alt=""
        className="h-12 w-12 rounded-lg bg-surface-raised object-cover"
      />
    );
  }
  // A model's picture belongs to its product card, which has no screen of its own.
  if (canWrite && row.key.startsWith("u:")) {
    return (
      <Link
        to={`/equipment/${row.key.slice(2)}/edit`}
        aria-label={t("customerPage.addPictureOf", { name: row.name })}
        className={buttonVariants({ variant: "outline", size: "sm" })}
      >
        {t("customerPage.addPicture")}
      </Link>
    );
  }
  return <span className="text-on-muted">—</span>;
}

function ThingRow({
  row,
  currency,
  category,
  canWrite,
  onShown,
  onDescribe,
}: RowProps & { category: string | undefined }) {
  const { t } = useTranslation("rentals");
  const price = usePriceText();
  return (
    <tr className="border-b border-border last:border-b-0">
      <td className="px-4 py-2">
        <Switch
          label={
            <span className="sr-only">
              {t("customerPage.showNamed", { name: row.name })}
            </span>
          }
          checked={row.shown}
          disabled={!canWrite}
          onCheckedChange={onShown}
        />
      </td>
      <td className="px-4 py-2">
        <Picture row={row} canWrite={canWrite} />
      </td>
      <td className="px-4 py-2 [overflow-wrap:anywhere]">{row.name}</td>
      <td className="px-4 py-2 text-on-muted">{category}</td>
      <td className="px-4 py-2 text-right tabular-nums">{row.units}</td>
      <td className="whitespace-nowrap px-4 py-2 tabular-nums">
        {price(row, currency)}
      </td>
      <td className="px-4 py-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="whitespace-nowrap"
          aria-label={t("customerPage.describeNamed", { name: row.name })}
          onClick={onDescribe}
        >
          {t("customerPage.describe")}
        </Button>
      </td>
    </tr>
  );
}

function ThingCard({ row, currency, canWrite, onShown, onDescribe }: RowProps) {
  const { t } = useTranslation("rentals");
  const price = usePriceText();
  return (
    <PhoneListRow
      title={row.name}
      onOpen={onDescribe}
      leading={
        row.image_url ? (
          <img
            src={row.image_url}
            alt=""
            className="h-12 w-12 rounded-lg bg-surface-raised object-cover"
          />
        ) : undefined
      }
      action={
        <Switch
          label={
            <span className="sr-only">
              {t("customerPage.showNamed", { name: row.name })}
            </span>
          }
          checked={row.shown}
          disabled={!canWrite}
          onCheckedChange={onShown}
        />
      }
    >
      <p className="m-0 mt-0.5 text-xs text-on-muted">
        {t("customerPage.units", { count: row.units })}
        {" · "}
        {price(row, currency)}
      </p>
    </PhoneListRow>
  );
}

function DescriptionSheet({
  row,
  canWrite,
  onClose,
}: {
  row: CatalogueRow;
  canWrite: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation("rentals");
  const update = useUpdateCatalogueThings();
  const [text, setText] = useState(row.description ?? "");
  return (
    <Sheet
      open
      onClose={onClose}
      maxWidth="md"
      aria-label={t("customerPage.describeNamed", { name: row.name })}
    >
      <SheetHeader title={row.name} onClose={onClose} />
      <SheetBody className="p-5">
        <Textarea
          label={t("customerPage.column.description")}
          maxLength={2000}
          rows={6}
          disabled={!canWrite}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("form.cancel")}
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={!canWrite}
            isLoading={update.isPending}
            onClick={() =>
              update.mutate(
                { keys: [row.key], description: text },
                { onSuccess: onClose },
              )
            }
          >
            {t("customerPage.save")}
          </Button>
        </SheetActions>
      </SheetFooter>
    </Sheet>
  );
}
