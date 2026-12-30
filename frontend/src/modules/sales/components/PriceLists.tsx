import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  Button,
  ConfirmDialog,
  FormSheetFooter,
  Input,
  QueryResult,
  SearchableCombobox,
  Sheet,
  SheetBody,
  SheetHeader,
  decimalForInput,
  formatQuantityLocale,
  formatQuantityLocalized,
  unitLabel,
  useFormGuard,
  useOrganizationCurrency,
  typedDecimal,
  typedNumber,
  typedNumberError,
} from "@/module-sdk";

import type { PriceList, SalesProductHit } from "../api/sales";
import {
  useAddPriceRow,
  useCreatePriceList,
  useDeletePriceList,
  usePriceLists,
  useProductSearch,
  useRemovePriceRow,
  useUpdatePriceList,
} from "../hooks/useSales";
import { useUnitMoney } from "../lib/money";

/** The price lists: named sets of prices and quantity breaks, or a percent over the base. */
export function PriceLists({ canManage }: { canManage: boolean }) {
  const lists = usePriceLists();
  return (
    <div className="flex flex-col gap-3">
      <QueryResult query={lists}>
        {(data) =>
          data.items.map((list) => (
            <ListBlock key={list.id} list={list} canManage={canManage} />
          ))
        }
      </QueryResult>
      {canManage ? <NewListForm /> : null}
    </div>
  );
}

/** -100 gives the goods away; anything lower would price them below zero. */
const belowFree = (percent: string) => typedNumber(percent) < -100;

/** Whether a price row has its price and no box holding text that is no number. */
const rowFilled = (price: string, quantity: string) =>
  price.trim() !== "" && ![price, quantity].some(typedNumberError);

/** A list's own two fields: its name and its percent over the base price. */
function ListFields({
  name,
  percent,
  onName,
  onPercent,
}: {
  name: string;
  percent: string;
  onName: (value: string) => void;
  onPercent: (value: string) => void;
}) {
  const { t } = useTranslation("sales");
  return (
    <>
      <Input
        label={t("prices.lists.name")}
        value={name}
        onChange={(event) => onName(event.target.value)}
      />
      <Input
        label={t("prices.lists.rule")}
        inputMode="decimal"
        value={percent}
        error={
          belowFree(percent)
            ? t("prices.lists.ruleTooLow")
            : typedNumberError(percent)
        }
        onChange={(event) => onPercent(event.target.value)}
      />
    </>
  );
}

function NewListForm() {
  const { t } = useTranslation("sales");
  const create = useCreatePriceList();
  const [name, setName] = useState("");
  const [percent, setPercent] = useState("");
  const holdsInput = name.trim() !== "" || percent.trim() !== "";
  const refused = belowFree(percent) || Boolean(typedNumberError(percent));
  useFormGuard(holdsInput, t("prices.guardName"));
  return (
    <form
      className="flex max-w-4xl flex-col gap-2 border-t border-border pt-3"
      data-holds-input={holdsInput || undefined}
      onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim() || refused) return;
        create.mutate(
          {
            name: name.trim(),
            rule_percent: percent.trim() ? typedDecimal(percent) : undefined,
          },
          {
            onSuccess: () => {
              setName("");
              setPercent("");
            },
          },
        );
      }}
    >
      <h2 className="m-0 text-sm font-semibold">
        {t("prices.lists.newTitle")}
      </h2>
      <div className="field-row grid gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
        <ListFields
          name={name}
          percent={percent}
          onName={setName}
          onPercent={setPercent}
        />
        <Button
          type="submit"
          variant="primary"
          // Level with the fields, not the label, once a refusal sits under one.
          className={refused ? "md:mt-[1.375rem]" : undefined}
          disabled={!name.trim() || refused}
          isLoading={create.isPending}
        >
          {t("prices.lists.add")}
        </Button>
      </div>
    </form>
  );
}

function EditListSheet({
  list,
  onClose,
}: {
  list: PriceList;
  onClose: () => void;
}) {
  const { t } = useTranslation("sales");
  const update = useUpdatePriceList();
  const [first] = useState(() => ({
    name: list.name,
    percent: list.rule_percent ? decimalForInput(list.rule_percent) : "",
    version: list.version,
  }));
  const [name, setName] = useState(first.name);
  const [percent, setPercent] = useState(first.percent);
  useFormGuard(
    name !== first.name || percent !== first.percent,
    t("prices.guardName"),
  );
  const valid =
    name.trim() !== "" && !belowFree(percent) && !typedNumberError(percent);
  const submit = () => {
    if (!valid) return;
    update.mutate(
      {
        id: list.id,
        data: {
          name: name.trim(),
          rule_percent: percent.trim() ? typedDecimal(percent) : null,
          version: first.version,
        },
      },
      { onSuccess: onClose },
    );
  };
  const title = t("prices.lists.editTitle");
  return (
    <Sheet open onClose={onClose} maxWidth="md" aria-label={title}>
      <SheetHeader title={title} onClose={onClose} />
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <SheetBody className="flex flex-col gap-4 p-5">
          <ListFields
            name={name}
            percent={percent}
            onName={setName}
            onPercent={setPercent}
          />
        </SheetBody>
        <FormSheetFooter
          isPending={update.isPending}
          lineCount={0}
          cancelText={t("common.cancel")}
          submitText={t("common.save")}
          submitDisabled={!valid}
          onCancel={onClose}
          onSubmit={submit}
        />
      </form>
    </Sheet>
  );
}

function ListBlock({
  list,
  canManage,
}: {
  list: PriceList;
  canManage: boolean;
}) {
  const { t } = useTranslation("sales");
  const money = useUnitMoney();
  const remove = useDeletePriceList();
  const removeRow = useRemovePriceRow();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [removingRow, setRemovingRow] = useState<
    PriceList["rows"][number] | null
  >(null);
  const assigned = list.customer_names.length > 0;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 break-words">
          <span className="block text-sm font-semibold">
            {list.name}
            {list.rule_percent
              ? ` · ${t("prices.lists.ruleShown", {
                  percent: formatQuantityLocale(list.rule_percent),
                })}`
              : ""}
          </span>
          <span className="block text-sm text-on-muted">
            {t("prices.lists.customers", {
              customers: list.customer_ids.length,
            })}
          </span>
        </div>
        {canManage ? (
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="outline"
              aria-label={t("prices.lists.editNamed", { name: list.name })}
              onClick={() => setEditing(true)}
            >
              {t("common.edit")}
            </Button>
            <Button
              variant="ghostDanger"
              aria-label={t("prices.lists.removeNamed", { name: list.name })}
              onClick={() => setConfirming(true)}
            >
              {t("common.remove")}
            </Button>
          </div>
        ) : null}
      </div>
      {list.rows.length > 0 ? (
        <ul className="m-0 list-none p-0 text-sm">
          {list.rows.map((row) => (
            <li
              key={row.id}
              className="flex max-w-4xl items-center justify-between gap-2 py-1"
            >
              <span className="min-w-0 flex-1 break-words">
                {row.product_name} ·{" "}
                {t("prices.lists.from", {
                  quantity: formatQuantityLocalized(
                    t,
                    row.min_quantity,
                    row.unit,
                  ),
                })}
              </span>
              <span className="tabular-nums">
                {money(row.price, list.currency)}
                {row.unit ? ` / ${unitLabel(t, row.unit)}` : ""}
              </span>
              {canManage ? (
                <Button
                  variant="ghostDanger"
                  aria-label={t("prices.lists.removeRowNamed", {
                    name: row.product_name,
                  })}
                  onClick={() => setRemovingRow(row)}
                >
                  {t("common.remove")}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {canManage ? <RowForm listId={list.id} currency={list.currency} /> : null}
      {editing ? (
        <EditListSheet list={list} onClose={() => setEditing(false)} />
      ) : null}
      <ConfirmDialog
        variant="danger"
        open={confirming}
        title={t("prices.lists.removeTitle", { name: list.name })}
        message={t(
          assigned
            ? "prices.lists.removeHintCustomers"
            : "prices.lists.removeHint",
        )}
        confirmLabel={t("common.remove")}
        onConfirm={() =>
          remove.mutate(list.id, { onSuccess: () => setConfirming(false) })
        }
        onCancel={() => setConfirming(false)}
      >
        {assigned ? (
          <ul className="m-0 max-h-40 overflow-y-auto break-words pl-5 text-sm">
            {list.customer_names.map((customer, index) => (
              <li key={index}>{customer}</li>
            ))}
          </ul>
        ) : null}
      </ConfirmDialog>
      <ConfirmDialog
        variant="danger"
        open={removingRow !== null}
        title={t("prices.lists.removeRowTitle", {
          name: removingRow?.product_name ?? "",
        })}
        message={t("prices.lists.removeRowHint")}
        confirmLabel={t("common.remove")}
        onConfirm={async () => {
          if (!removingRow) return;
          await removeRow.mutateAsync({ id: list.id, rowId: removingRow.id });
          setRemovingRow(null);
        }}
        onCancel={() => setRemovingRow(null)}
      />
    </div>
  );
}

function RowForm({
  listId,
  currency,
}: {
  listId: string;
  /** The list's own currency; the organization's where it names none. */
  currency: string | null;
}) {
  const { t } = useTranslation("sales");
  const organizationCurrency = useOrganizationCurrency();
  const add = useAddPriceRow();
  const [query, setQuery] = useState("");
  const [productId, setProductId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [price, setPrice] = useState("");
  const holdsInput =
    productId !== "" || price.trim() !== "" || quantity !== "1";
  useFormGuard(holdsInput, t("prices.guardName"));
  const hits = useProductSearch(query);
  const known = useRef(new Map<string, SalesProductHit>());
  for (const hit of hits.data?.items ?? []) known.current.set(hit.id, hit);
  const options = (hits.data?.items ?? []).map((hit) => ({
    id: hit.id,
    name: hit.name,
    path: hit.sku ?? "",
  }));
  const picked = productId ? known.current.get(productId) : undefined;
  const chosen = picked
    ? [{ id: picked.id, name: picked.name, path: picked.sku ?? "" }]
    : [];
  // The unit the quantity counts, and what one price is for.
  const unit = unitLabel(t, picked?.unit);
  const priceFor = [currency ?? organizationCurrency, unit]
    .filter(Boolean)
    .join(" / ");
  return (
    <form
      className="field-row grid max-w-4xl grid-cols-2 gap-2 md:grid-cols-[minmax(0,1fr)_8rem_11rem_auto]"
      data-holds-input={holdsInput || undefined}
      onSubmit={(event) => {
        event.preventDefault();
        if (!productId || !rowFilled(price, quantity)) return;
        add.mutate(
          {
            id: listId,
            data: {
              product_template_id: productId,
              min_quantity: typedDecimal(quantity),
              price: typedDecimal(price),
            },
          },
          {
            onSuccess: () => {
              setProductId("");
              setPrice("");
              setQuantity("1");
            },
          },
        );
      }}
    >
      <div className="col-span-full min-w-0 md:col-span-1">
        <SearchableCombobox
          id={`sales-list-${listId}-product`}
          label={t("lines.product")}
          options={options.length > 0 || query ? options : chosen}
          value={productId}
          onChange={setProductId}
          onSearchChange={setQuery}
          loading={hits.isFetching}
          placeholder={t("lines.chooseProduct")}
          searchPlaceholder={t("lines.searchProduct")}
          emptyMessage={
            !query.trim()
              ? t("lines.typeToSearch")
              : hits.isError
                ? t("lines.searchFailed")
                : t("lines.noProduct")
          }
          title={t("lines.product")}
        />
      </div>
      <Input
        label={t("prices.lists.minQuantity")}
        inputMode="decimal"
        suffix={unit || undefined}
        value={quantity}
        error={typedNumberError(quantity)}
        onChange={(event) => setQuantity(event.target.value)}
      />
      <Input
        label={t("prices.net")}
        inputMode="decimal"
        suffix={priceFor || undefined}
        value={price}
        error={typedNumberError(price)}
        onChange={(event) => setPrice(event.target.value)}
      />
      <Button
        type="submit"
        variant="outline"
        className="col-span-full md:col-span-1"
        disabled={!productId || !rowFilled(price, quantity)}
        isLoading={add.isPending}
      >
        {t("prices.lists.addRow")}
      </Button>
    </form>
  );
}
