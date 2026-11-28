import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { WorkspaceFolder } from "@/components/workspace-folder";
import { PRIORITY_TITLES, parseLabels } from "@/lib/kanban/board";
import { readRecent } from "@/lib/workspace-folder";
import type {
  KanbanAdwId,
  KanbanCard,
  KanbanPriority,
} from "../../../backend/src/kanban/contract.ts";
import { ADWS, CONFIG_PRESETS, DEFAULT_CONFIG_ID } from "../../software-factory-acp/adw-catalog.ts";

/** What the dialog hands back: the fields of a new card, or the changed ones of an edit */
export interface CardFields {
  title: string;
  description: string;
  priority: KanbanPriority;
  due_date: string | null;
  labels: string[];
  folder: string;
  adw_override: KanbanAdwId | null;
  config_id: string;
}

const AUTO = "auto";

function initial(card: KanbanCard | null): CardFields {
  return {
    title: card?.title ?? "",
    description: card?.description ?? "",
    priority: card?.priority ?? "medium",
    due_date: card?.due_date ?? null,
    labels: card?.labels ?? [],
    // a new card starts in the folder last used anywhere in the demo
    folder: card?.folder ?? readRecent()[0] ?? "",
    adw_override: card?.adw_override ?? null,
    config_id: card?.config_id ?? DEFAULT_CONFIG_ID,
  };
}

/**
 * Creates a card (card = null) or edits one. The ADW override can only change in Backlog, and the
 * folder not while the card has a run: the backend refuses both, so the fields say so first.
 */
export function CardDialog({
  open,
  card,
  onOpenChange,
  onSubmit,
}: {
  open: boolean;
  card: KanbanCard | null;
  onOpenChange: (open: boolean) => void;
  onSubmit: (fields: CardFields) => Promise<void>;
}) {
  const [fields, setFields] = useState<CardFields>(() => initial(card));
  const [labelsText, setLabelsText] = useState("");
  const [checkingFolder, setCheckingFolder] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const next = initial(card);
    setFields(next);
    setLabelsText(next.labels.join(", "));
    setError(null);
  }, [open, card]);

  const set = <K extends keyof CardFields>(key: K, value: CardFields[K]) =>
    setFields((current) => ({ ...current, [key]: value }));

  const overrideLocked = !!card && card.column_id !== "backlog";
  const folderLocked =
    !!card && ["pending", "queued", "choosing", "running", "cancelling"].includes(card.run_state);
  const canSubmit =
    fields.title.trim() !== "" && fields.folder !== "" && !checkingFolder && !saving;

  // Not a <form>: Enter in the folder field applies the folder, and must not also submit the card
  // with the folder it had before
  const submit = async () => {
    if (!canSubmit) return;
    setSaving(true);
    setError(null);
    try {
      await onSubmit({ ...fields, title: fields.title.trim(), labels: parseLabels(labelsText) });
      onOpenChange(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <div className="space-y-4">
          <DialogHeader>
            <DialogTitle>{card ? "Edit task" : "New task"}</DialogTitle>
            <DialogDescription>
              {card
                ? "Changes apply to the next run."
                : "It lands in Backlog. Drag it to In Progress to start the Software Factory on it."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            <Label htmlFor="kanban-title">Title</Label>
            <Input
              id="kanban-title"
              value={fields.title}
              onChange={(event) => set("title", event.target.value)}
              placeholder="Add a dark mode toggle"
              maxLength={300}
              autoFocus
              onKeyDown={(event) => {
                if (event.key === "Enter") void submit();
              }}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="kanban-description">Description</Label>
            <Textarea
              id="kanban-description"
              value={fields.description}
              onChange={(event) => set("description", event.target.value)}
              placeholder="What to build, and how you'll know it's done. The factory gets this as the request."
              rows={5}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Priority</Label>
              <Select
                value={fields.priority}
                onValueChange={(value) => set("priority", value as KanbanPriority)}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(PRIORITY_TITLES) as KanbanPriority[]).map((priority) => (
                    <SelectItem key={priority} value={priority}>
                      {PRIORITY_TITLES[priority]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="kanban-due">Due date</Label>
              <Input
                id="kanban-due"
                type="date"
                value={fields.due_date ?? ""}
                onChange={(event) => set("due_date", event.target.value || null)}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="kanban-labels">Labels</Label>
            <Input
              id="kanban-labels"
              value={labelsText}
              onChange={(event) => setLabelsText(event.target.value)}
              placeholder="frontend, auth"
            />
          </div>

          <div className="space-y-1.5">
            {folderLocked ? (
              <>
                <Label>Folder</Label>
                <p className="font-mono text-xs break-all">{fields.folder}</p>
                <p className="text-xs text-muted-foreground">Fixed while the card has a run.</p>
              </>
            ) : (
              <WorkspaceFolder
                label="Folder the factory works in"
                value={fields.folder}
                onApply={(path) => set("folder", path)}
                onCheckingChange={setCheckingFolder}
              />
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>ADW</Label>
              <Select
                value={fields.adw_override ?? AUTO}
                onValueChange={(value) =>
                  set("adw_override", value === AUTO ? null : (value as KanbanAdwId))
                }
                disabled={overrideLocked}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={AUTO}>Let the agent choose</SelectItem>
                  {ADWS.map((adw) => (
                    <SelectItem key={adw.id} value={adw.id}>
                      {adw.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {overrideLocked
                  ? "Only changes in Backlog."
                  : fields.adw_override
                    ? ADWS.find((adw) => adw.id === fields.adw_override)?.description
                    : "Picked for the task when it moves to In Progress."}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label>Roster</Label>
              <Select value={fields.config_id} onValueChange={(value) => set("config_id", value)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CONFIG_PRESETS.map((preset) => (
                    <SelectItem key={preset.id} value={preset.id}>
                      {preset.name}
                    </SelectItem>
                  ))}
                  <SelectItem value="workspace">The folder's own roster</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {CONFIG_PRESETS.find((preset) => preset.id === fields.config_id)?.description ??
                  "The folder's .factory/sssf.config.yaml."}
              </p>
            </div>
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="button" disabled={!canSubmit} onClick={() => void submit()}>
              {saving ? "Saving…" : card ? "Save" : "Create task"}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
