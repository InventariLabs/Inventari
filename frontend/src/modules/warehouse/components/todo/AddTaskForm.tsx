import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { DateInput } from "@/components/ui/DateInput";
import { Input } from "@/components/ui/Input";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { cn } from "@/lib/utils";
import type { Member } from "@/modules/warehouse/components/todo/WorkItemRow";
import { useCreateCustomWorkItem } from "@/modules/warehouse/hooks/useWorkItems";

/** A job nobody would write a document for — "move the rack" — added to the
 * list by hand, with an optional day. On the list, who it is for is chosen on
 * its row, the way it is for every other task; where the form is given
 * `members` (the board) it asks for the person too. Under the list
 * (`inTaskColumns`) its fields stand in the list's own columns from `md` up. */
export function AddTaskForm({
  members,
  inTaskColumns = false,
  onCreated,
}: {
  members?: Member[];
  /** The form's parent is the grid whose columns the task rows share. */
  inTaskColumns?: boolean;
  onCreated?: () => void;
} = {}) {
  const { t } = useTranslation("warehouse");
  const create = useCreateCustomWorkItem();
  const [title, setTitle] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [assigneeId, setAssigneeId] = useState("");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) return;
    create.mutate(
      {
        title: trimmed,
        due_date: dueDate || null,
        ...(members && { assignee_id: assigneeId || null }),
      },
      {
        onSuccess: () => {
          setTitle("");
          setDueDate("");
          setAssigneeId("");
          onCreated?.();
        },
      },
    );
  };

  return (
    <Card
      className={cn(
        "p-3 sm:p-4",
        inTaskColumns && "md:grid md:grid-cols-subgrid",
      )}
    >
      <form
        onSubmit={submit}
        className={cn(
          "flex flex-wrap items-end gap-3",
          inTaskColumns &&
            "md:col-span-full md:grid md:grid-cols-subgrid md:gap-0",
        )}
        aria-label={t("todo.addTask.title")}
      >
        <Input
          label={t("todo.addTask.label")}
          placeholder={t("todo.addTask.placeholder")}
          value={title}
          maxLength={200}
          onChange={(e) => setTitle(e.target.value)}
          wrapperClassName={cn(
            "flex-1 min-w-48",
            inTaskColumns && "md:col-span-2 md:min-w-0",
          )}
        />
        {members && (
          <NativeSelect
            label={t("todo.addTask.person")}
            value={assigneeId}
            onChange={(e) => setAssigneeId(e.target.value)}
            wrapperClassName="w-full sm:w-44"
          >
            <option value="">{t("todo.unassigned")}</option>
            {members.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </NativeSelect>
        )}
        <DateInput
          label={t("todo.addTask.due")}
          value={dueDate}
          onChange={setDueDate}
          wrapperClassName={cn(
            "w-full sm:w-44",
            inTaskColumns && "md:ml-6 md:w-auto md:min-w-40",
          )}
        />
        <Button
          type="submit"
          className={cn("max-sm:w-full", inTaskColumns && "md:ml-3")}
          leftIcon={<Plus size={16} />}
          disabled={!title.trim() || create.isPending}
        >
          {t("todo.addTask.submit")}
        </Button>
      </form>
    </Card>
  );
}
