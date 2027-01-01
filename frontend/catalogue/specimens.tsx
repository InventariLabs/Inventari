import { useState, type ReactNode } from "react";
import {
  Archive,
  Check,
  Clock,
  Copy,
  MapPin,
  Package,
  Pencil,
  Plus,
  Search,
  Star,
  Trash2,
  Truck,
  X,
} from "lucide-react";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { Checkbox } from "@/components/ui/Checkbox";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DateInput } from "@/components/ui/DateInput";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { NativeSelect } from "@/components/ui/NativeSelect";
import Pagination from "@/components/ui/Pagination";
import { SearchableCombobox } from "@/components/ui/SearchableCombobox";
import { Select } from "@/components/ui/Select";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";
import { StatStrip } from "@/components/ui/StatStrip";
import { Switch } from "@/components/ui/Switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { TabTiles } from "@/components/ui/TabTiles";
import { Textarea } from "@/components/ui/Textarea";
import texts from "./pl.json";

const { headings, letters, sample, specimens } = texts;
const noop = () => {};
const TWO = "grid-cols-1 md:grid-cols-2";
const THREE = "grid-cols-1 md:grid-cols-3";

/**
 * One specimen: the control and, under it, its name and when it is used.
 * `check-component-catalogue.mjs` counts the buttons and badges inside an `S`.
 */
function S({
  id,
  children,
}: {
  id: keyof typeof specimens;
  children: ReactNode;
}) {
  const { name, when }: { name: string; when?: string } = specimens[id];
  return (
    <div className="min-w-0">
      <div className="flex min-h-11 items-center">{children}</div>
      <div className="mt-2 text-xs font-medium text-on">{name}</div>
      {when && <div className="text-xs text-on-secondary">{when}</div>}
    </div>
  );
}

function Group({
  title,
  cols = "grid-cols-2 md:grid-cols-4",
  children,
}: {
  title: string;
  cols?: string;
  children: ReactNode;
}) {
  return (
    <section className="mb-8 last:mb-0">
      <h2 className="mb-3 font-sans text-sm font-semibold text-on">{title}</h2>
      <div className={`grid gap-6 ${cols}`}>{children}</div>
    </section>
  );
}

const SWATCHES = [
  ["brand", "bg-primary-700"],
  ["success", "bg-success-600"],
  ["warning", "bg-amber-500"],
  ["danger", "bg-red-600"],
  ["info", "bg-blue-600"],
  ["text", "bg-current text-on"],
  ["secondaryText", "bg-current text-on-secondary"],
  ["border", "bg-border"],
] as const;

// The classes of UI_GUIDELINES §1.2.
const LETTERS = [
  ["pageTitle", "text-lg md:text-xl font-semibold"],
  ["windowTitle", "text-base md:text-lg font-semibold"],
  ["sectionTitle", "text-sm md:text-base font-semibold"],
  ["recordName", "text-sm font-semibold"],
  ["body", "text-sm"],
  ["label", "text-xs font-medium"],
  ["badge", "text-[10px] font-medium"],
] as const;

function Base() {
  return (
    <>
      <Group title={headings.colors}>
        {SWATCHES.map(([id, colour]) => (
          <S key={id} id={id}>
            <div className={`h-11 w-full rounded-lg ${colour}`} />
          </S>
        ))}
      </Group>
      <Group title={headings.letters} cols="grid-cols-1">
        <div className="divide-y divide-border">
          {LETTERS.map(([id, classes]) => (
            <div key={id} className="flex items-baseline gap-4 py-2.5">
              <span className="w-28 shrink-0 text-xs text-on-secondary">
                {letters[id].size}
              </span>
              <span className={`${classes} text-on`}>{letters[id].use}</span>
            </div>
          ))}
        </div>
      </Group>
    </>
  );
}

function Buttons() {
  return (
    <>
      <Group title={headings.kinds}>
        <S id="primary">
          <Button>{sample.issue}</Button>
        </S>
        <S id="outline">
          <Button variant="outline">{sample.filter}</Button>
        </S>
        <S id="secondary">
          <Button variant="secondary">{sample.cancel}</Button>
        </S>
        <S id="ghost">
          <Button variant="ghost">{sample.more}</Button>
        </S>
        <S id="ghostDanger">
          <Button variant="ghostDanger">{sample.deactivate}</Button>
        </S>
        <S id="filledDanger">
          <Button variant="danger">{sample.delete}</Button>
        </S>
        <S id="chosen">
          <Button variant="success" leftIcon={<Check size={16} />} aria-pressed>
            {sample.chosen}
          </Button>
        </S>
        <S id="link">
          <Button variant="link">{sample.details}</Button>
        </S>
      </Group>
      <Group title={headings.heights}>
        <S id="normalHeight">
          <Button>{sample.save}</Button>
        </S>
        <S id="smallHeight">
          <Button size="sm">{sample.save}</Button>
        </S>
        <S id="largeHeight">
          <Button size="lg">{sample.save}</Button>
        </S>
        <S id="iconOnly">
          <div className="flex items-center gap-2">
            <Button size="icon" variant="outline" aria-label={sample.edit}>
              <Pencil size={18} />
            </Button>
            <Button size="iconSm" variant="ghost" aria-label={sample.close}>
              <X size={16} />
            </Button>
          </div>
        </S>
        <S id="inline">
          <Button size="inline" variant="ghost" aria-label={sample.favourite}>
            <Star size={16} />
          </Button>
        </S>
        <S id="row">
          <Button size="row" variant="outline">
            <MapPin size={16} />
            {sample.openPlace}
          </Button>
        </S>
        <S id="content">
          <div className="flex flex-col items-start gap-2">
            <Button size="content" variant="outline" className="py-2">
              {sample.longAction}
            </Button>
            <Button size="contentSm" variant="outline" className="py-1">
              {sample.longAction}
            </Button>
          </div>
        </S>
      </Group>
      <Group title={headings.states}>
        <S id="withIcon">
          <Button leftIcon={<Plus size={16} />}>{sample.addProduct}</Button>
        </S>
        <S id="busy">
          <Button isLoading>{sample.saving}</Button>
        </S>
        <S id="disabled">
          <Button disabled>{sample.save}</Button>
        </S>
        <S id="outlineDisabled">
          <Button variant="outline" disabled>
            {sample.filter}
          </Button>
        </S>
      </Group>
    </>
  );
}

const PLACES = [
  { id: "main", name: sample.mainStore },
  { id: "shelf", name: sample.shelf },
  { id: "cold", name: sample.coldRoom },
];

function Fields() {
  const [date, setDate] = useState("2027-01-15");
  const [listed, setListed] = useState("main");
  const [coloured, setColoured] = useState("main");
  const [searched, setSearched] = useState("shelf");
  return (
    <>
      <Group title={headings.textField} cols={THREE}>
        <S id="plainInput">
          <Input
            label={sample.name}
            defaultValue={sample.drill}
            wrapperClassName="w-full"
          />
        </S>
        <S id="requiredInput">
          <Input
            label={sample.serial}
            required
            placeholder={sample.serialExample}
            wrapperClassName="w-full"
          />
        </S>
        <S id="wrongInput">
          <Input
            label={sample.quantity}
            defaultValue={sample.negative}
            error={sample.negativeError}
            wrapperClassName="w-full"
          />
        </S>
        <S id="unitInput">
          <Input
            label={sample.weight}
            defaultValue={sample.weightValue}
            suffix={sample.weightUnit}
            wrapperClassName="w-full"
          />
        </S>
        <S id="searchInput">
          <Input
            aria-label={sample.search}
            placeholder={sample.searchProduct}
            leftIcon={<Search size={16} />}
            wrapperClassName="w-full"
          />
        </S>
        <S id="disabledInput">
          <Input
            label={sample.code}
            defaultValue={sample.codeValue}
            disabled
            wrapperClassName="w-full"
          />
        </S>
      </Group>
      <Group title={headings.otherFields} cols={THREE}>
        <S id="list">
          <NativeSelect
            label={sample.place}
            value={listed}
            onChange={(event) => setListed(event.target.value)}
            wrapperClassName="w-full"
          >
            {PLACES.map((place) => (
              <option key={place.id} value={place.id}>
                {place.name}
              </option>
            ))}
          </NativeSelect>
        </S>
        <S id="iconList">
          <Select
            label={sample.place}
            options={PLACES.map((place, i) => ({
              ...place,
              color: ["#3b82f6", "#f59e0b", "#0ea5e9"][i],
            }))}
            value={coloured}
            onChange={setColoured}
            wrapperClassName="w-full"
          />
        </S>
        <S id="searchList">
          <SearchableCombobox
            label={sample.category}
            options={PLACES}
            value={searched}
            onChange={setSearched}
            wrapperClassName="w-full"
          />
        </S>
        <S id="date">
          <DateInput
            label={sample.returnBy}
            value={date}
            onChange={setDate}
            wrapperClassName="w-full"
          />
        </S>
        <S id="longText">
          <Textarea
            label={sample.notes}
            rows={3}
            defaultValue={sample.notesValue}
            wrapperClassName="w-full"
          />
        </S>
      </Group>
    </>
  );
}

function Choices() {
  const [deposit, setDeposit] = useState(true);
  const [shown, setShown] = useState(true);
  const [billing, setBilling] = useState("day");
  return (
    <>
      <Group title={headings.ticking} cols={THREE}>
        <S id="checked">
          <Checkbox
            label={sample.deposit}
            checked={deposit}
            onChange={(event) => setDeposit(event.target.checked)}
          />
        </S>
        <S id="unchecked">
          <Checkbox label={sample.archived} />
        </S>
        <S id="disabledCheckbox">
          <Checkbox label={sample.adminOnly} disabled />
        </S>
        <S id="switch">
          <Switch
            label={sample.showEmpty}
            checked={shown}
            onCheckedChange={setShown}
          />
        </S>
      </Group>
      <Group title={headings.choosing} cols="grid-cols-1">
        <S id="choice">
          <ChoiceGroup
            className="w-full"
            label={sample.billing}
            value={billing}
            onChange={setBilling}
            options={[
              { id: "hour", label: sample.perHour },
              { id: "day", label: sample.perDay },
              { id: "week", label: sample.perWeek },
            ]}
          />
        </S>
      </Group>
    </>
  );
}

function Badges() {
  return (
    <Group title={headings.badges}>
      <S id="badgeSuccess">
        <Badge variant="success">{sample.available}</Badge>
      </S>
      <S id="badgeWarning">
        <Badge variant="warning">{sample.runningOut}</Badge>
      </S>
      <S id="badgeDanger">
        <Badge variant="danger">{sample.overdue}</Badge>
      </S>
      <S id="badgeInfo">
        <Badge variant="info">{sample.issued}</Badge>
      </S>
      <S id="badgeSecondary">
        <Badge variant="secondary">{sample.draft}</Badge>
      </S>
      <S id="badgeOutline">
        <Badge variant="outline">{sample.workshop}</Badge>
      </S>
      <S id="badgeBrand">
        <Badge>{sample.new}</Badge>
      </S>
    </Group>
  );
}

function Layout() {
  const [tab, setTab] = useState("all");
  const [skip, setSkip] = useState(20);
  return (
    <>
      <Group title={headings.figures} cols="grid-cols-1">
        <S id="figures">
          <StatStrip
            className="w-full"
            items={[
              { key: "total", label: sample.total, value: 128 },
              {
                key: "issued",
                label: sample.allIssued,
                value: 36,
                tone: "info",
              },
              {
                key: "low",
                label: sample.runningOut,
                value: 9,
                tone: "warning",
              },
              { key: "late", label: sample.overdue, value: 4, tone: "danger" },
            ]}
          />
        </S>
      </Group>
      <Group title={headings.tabs} cols="grid-cols-1">
        <S id="tabs">
          <Tabs defaultValue="all" value={tab} onValueChange={setTab}>
            <TabsList>
              <TabsTrigger value="all">{sample.all}</TabsTrigger>
              <TabsTrigger value="issued">{sample.allIssued}</TabsTrigger>
              <TabsTrigger value="late">{sample.overdue}</TabsTrigger>
            </TabsList>
          </Tabs>
        </S>
        <S id="tabTiles">
          <Tabs defaultValue="all" value={tab} onValueChange={setTab}>
            <TabTiles
              aria-label={headings.tabs}
              tiles={[
                { value: "all", label: sample.all, icon: Package },
                { value: "issued", label: sample.allIssued, icon: Truck },
                { value: "late", label: sample.overdue, icon: Clock },
              ]}
            />
          </Tabs>
        </S>
      </Group>
      <Group title={headings.cards} cols={TWO}>
        <S id="card">
          <Card className="w-full">
            <CardHeader>
              <CardTitle>{sample.drill}</CardTitle>
              <CardDescription>{sample.cardDetail}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex items-center justify-between">
                <Badge variant="success">{sample.available}</Badge>
                <Button size="sm" variant="outline">
                  {sample.issue}
                </Button>
              </div>
            </CardContent>
          </Card>
        </S>
        <S id="rowMenu">
          <Card className="w-full">
            <CardContent className="flex items-center justify-between gap-3 py-3">
              <span className="min-w-0 text-sm font-semibold">
                {sample.grinder}
              </span>
              <span className="flex items-center gap-2">
                <Button size="sm" variant="outline">
                  {sample.order}
                </Button>
                <ActionMenu
                  label={sample.moreActions}
                  actions={[
                    {
                      id: "edit",
                      label: sample.edit,
                      icon: <Pencil size={16} />,
                      onSelect: noop,
                    },
                    {
                      id: "duplicate",
                      label: sample.duplicate,
                      icon: <Copy size={16} />,
                      onSelect: noop,
                    },
                    {
                      id: "archive",
                      label: sample.archive,
                      icon: <Archive size={16} />,
                      onSelect: noop,
                    },
                    {
                      id: "delete",
                      label: sample.delete,
                      icon: <Trash2 size={16} />,
                      destructive: true,
                      onSelect: noop,
                    },
                  ]}
                />
              </span>
            </CardContent>
          </Card>
        </S>
      </Group>
      <Group title={headings.paging} cols="grid-cols-1">
        <S id="paging">
          <div className="w-full">
            <Pagination
              skip={skip}
              limit={20}
              total={128}
              onPrev={() => setSkip(Math.max(0, skip - 20))}
              onNext={() => setSkip(skip + 20)}
              onPageChange={(page) => setSkip((page - 1) * 20)}
            />
          </div>
        </S>
      </Group>
    </>
  );
}

function Empty() {
  return (
    <Group title={headings.empty} cols="grid-cols-1">
      <S id="empty">
        <EmptyState
          className="w-full"
          icon={Package}
          title={sample.noProducts}
          description={sample.noProductsDetail}
          primaryAction={
            <Button leftIcon={<Plus size={16} />}>{sample.addProduct}</Button>
          }
          secondaryAction={<Button variant="outline">{sample.fromFile}</Button>}
        />
      </S>
    </Group>
  );
}

function Panel() {
  return (
    <Sheet open onClose={noop} maxWidth="md">
      <SheetHeader title={sample.issueTitle} onClose={noop} />
      <SheetBody className="p-5">
        <div className="space-y-4">
          <Input label={sample.receiver} defaultValue={sample.receiverValue} />
          <Input
            label={sample.quantity}
            defaultValue={sample.one}
            suffix={sample.pieces}
          />
          <Checkbox label={sample.deposit} defaultChecked />
        </div>
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button variant="secondary">{sample.cancel}</Button>
          <Button>{sample.issue}</Button>
        </SheetActions>
      </SheetFooter>
    </Sheet>
  );
}

function Confirm() {
  return (
    <ConfirmDialog
      open
      variant="danger"
      title={sample.deleteTitle}
      message={sample.deleteMessage}
      confirmLabel={sample.delete}
      cancelLabel={sample.cancel}
      onConfirm={noop}
      onCancel={noop}
    />
  );
}

/** One per element of `pl.json`, by its id. */
export const ELEMENTS: Record<string, () => ReactNode> = {
  base: Base,
  buttons: Buttons,
  fields: Fields,
  choices: Choices,
  badges: Badges,
  layout: Layout,
  empty: Empty,
  panel: Panel,
  confirm: Confirm,
};
