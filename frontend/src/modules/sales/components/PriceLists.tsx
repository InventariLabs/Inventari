import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  Button,
  Card,
  ConfirmDialog,
  Input,
  QueryResult,
  SearchableCombobox,
  formatQuantityLocale,
  useFormGuard,
} from "@/module-sdk";

import type { PriceList } from "../api/sales";
import {
  useAddPriceRow,
  useCreatePriceList,
  useDeletePriceList,
  usePriceLists,
  useProductSearch,
  useRemovePriceRow,
} from "../hooks/useSales";
import { useMoney } from "../lib/money";

/** The price lists: named sets of prices and quantity breaks, or a percent over the base. */
export function PriceLists({ canManage }: { canManage: boolean }) {
  const { t } = useTranslation("sales");
  const lists = usePriceLists();
  const create = useCreatePriceList();
  const [name, setName] = useState("");
  const [percent, setPercent] = useState("");
  useFormGuard(
    name.trim() !== "" || percent.trim() !== "",
    t("prices.guardName"),
  );

  return (
    <Card className="flex flex-col gap-3 p-4">
      <h2 className="m-0 text-base font-semibold">{t("prices.lists.title")}</h2>
      <p className="m-0 text-sm text-on-muted">{t("prices.lists.hint")}</p>
      <QueryResult query={lists}>
        {(data) =>
          data.items.map((list) => (
            <ListBlock key={list.id} list={list} canManage={canManage} />
          ))
        }
      </QueryResult>
      {canManage ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate(
              {
                name: name.trim(),
                rule_percent: percent.trim()
                  ? percent.trim().replace(",", ".")
                  : undefined,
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
          <Input
            label={t("prices.lists.name")}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Input
            label={t("prices.lists.rule")}
            inputMode="decimal"
            value={percent}
            onChange={(event) => setPercent(event.target.value)}
          />
          <Button
            type="submit"
            variant="primary"
            disabled={!name.trim()}
            isLoading={create.isPending}
          >
            {t("prices.lists.add")}
          </Button>
        </form>
      ) : null}
    </Card>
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
  const money = useMoney();
  const remove = useDeletePriceList();
  const removeRow = useRemovePriceRow();
  const [confirming, setConfirming] = useState(false);
  const [removingRow, setRemovingRow] = useState<
    PriceList["rows"][number] | null
  >(null);
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold">
          {list.name}
          {list.rule_percent
            ? ` · ${t("prices.lists.ruleShown", {
                percent: formatQuantityLocale(list.rule_percent),
              })}`
            : ""}
        </span>
        <span className="text-sm text-on-muted">
          {t("prices.lists.customers", { customers: list.customer_ids.length })}
        </span>
        {canManage ? (
          <Button
            variant="ghostDanger"
            aria-label={t("prices.lists.removeNamed", { name: list.name })}
            onClick={() => setConfirming(true)}
          >
            {t("common.remove")}
          </Button>
        ) : null}
      </div>
      {list.rows.length > 0 ? (
        <ul className="m-0 list-none p-0 text-sm">
          {list.rows.map((row) => (
            <li
              key={row.id}
              className="flex items-center justify-between gap-2 py-1"
            >
              <span className="min-w-0 flex-1 truncate">
                {row.product_name} ·{" "}
                {t("prices.lists.from", {
                  quantity: formatQuantityLocale(row.min_quantity),
                })}
              </span>
              <span className="tabular-nums">
                {money(row.price, list.currency)}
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
      {canManage ? <RowForm listId={list.id} /> : null}
      <ConfirmDialog
        open={confirming}
        title={t("prices.lists.removeTitle", { name: list.name })}
        message={t("prices.lists.removeHint")}
        confirmLabel={t("common.remove")}
        onConfirm={() =>
          remove.mutate(list.id, { onSuccess: () => setConfirming(false) })
        }
        onCancel={() => setConfirming(false)}
      />
      <ConfirmDialog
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

function RowForm({ listId }: { listId: string }) {
  const { t } = useTranslation("sales");
  const add = useAddPriceRow();
  const [query, setQuery] = useState("");
  const [productId, setProductId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [price, setPrice] = useState("");
  useFormGuard(
    productId !== "" || price.trim() !== "" || quantity !== "1",
    t("prices.guardName"),
  );
  const hits = useProductSearch(query);
  const known = useRef(
    new Map<string, { id: string; name: string; sku: string | null }>(),
  );
  for (const hit of hits.data?.items ?? [])
    known.current.set(hit.id, { id: hit.id, name: hit.name, sku: hit.sku });
  const options = (hits.data?.items ?? []).map((hit) => ({
    id: hit.id,
    name: hit.name,
    path: hit.sku ?? "",
  }));
  const picked = productId ? known.current.get(productId) : undefined;
  const chosen = picked
    ? [{ id: picked.id, name: picked.name, path: picked.sku ?? "" }]
    : [];
  return (
    <form
      className="field-row flex flex-wrap gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        add.mutate(
          {
            id: listId,
            data: {
              product_template_id: productId,
              min_quantity: quantity.replace(",", "."),
              price: price.replace(",", "."),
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
      <Input
        label={t("prices.lists.minQuantity")}
        inputMode="decimal"
        value={quantity}
        onChange={(event) => setQuantity(event.target.value)}
      />
      <Input
        label={t("prices.net")}
        inputMode="decimal"
        value={price}
        onChange={(event) => setPrice(event.target.value)}
      />
      <Button
        type="submit"
        variant="outline"
        disabled={!productId || !price.trim()}
        isLoading={add.isPending}
      >
        {t("prices.lists.addRow")}
      </Button>
    </form>
  );
}
