import { ChevronDown, ChevronRight, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useLoad } from "@/lib/newio/use-load";
import type { NewioAgent, NewioMemoryScope } from "../../../../backend/src/newio/contract.ts";
import { useNewio, useNewioClient } from "../newio-context";

/** Inline editing for one piece of memory text */
function Editable({
  text,
  placeholder,
  onSave,
  onDelete,
  onCancel,
  startEditing = false,
}: {
  text: string;
  placeholder?: string;
  onSave: (text: string) => Promise<unknown>;
  onDelete?: () => Promise<unknown>;
  /** Called when an edit is abandoned, so a new, unsaved fact can disappear */
  onCancel?: () => void;
  startEditing?: boolean;
}) {
  const [editing, setEditing] = useState(startEditing);
  const [draft, setDraft] = useState(text);
  if (editing) {
    return (
      <div className="space-y-2 rounded-lg bg-newio-pane p-3">
        <Textarea
          autoFocus
          value={draft}
          rows={3}
          onChange={(event) => setDraft(event.target.value)}
          className="bg-background"
        />
        <div className="flex justify-end gap-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setEditing(false);
              onCancel?.();
            }}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            onClick={() => {
              void onSave(draft).then(() => setEditing(false));
            }}
          >
            Save
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="group flex items-start gap-3 rounded-lg bg-newio-pane px-4 py-3">
      <button
        type="button"
        className="min-w-0 flex-1 text-left whitespace-pre-wrap"
        onClick={() => {
          setDraft(text);
          setEditing(true);
        }}
      >
        {text || <span className="text-muted-foreground">{placeholder}</span>}
      </button>
      <button
        type="button"
        aria-label="Edit"
        onClick={() => {
          setDraft(text);
          setEditing(true);
        }}
        className="text-muted-foreground hover:text-foreground"
      >
        <Pencil className="size-4" />
      </button>
      {onDelete && (
        <button
          type="button"
          aria-label="Delete"
          onClick={() => void onDelete()}
          className="text-muted-foreground hover:text-destructive"
        >
          <Trash2 className="size-4" />
        </button>
      )}
    </div>
  );
}

/** A per-person or per-conversation scope, which only the agent itself edits */
function ReadOnlyScope({ scope }: { scope: NewioMemoryScope }) {
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <li className="rounded-lg border">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 px-4 py-2.5 text-left"
      >
        <Chevron className="size-4 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-medium">{scope.label}</span>
        <span className="text-xs text-muted-foreground">{scope.facts.length} facts</span>
      </button>
      {open && (
        <div className="space-y-2 border-t px-4 py-3 text-sm">
          <p className={scope.summary ? "" : "text-muted-foreground"}>
            {scope.summary ?? "No summary yet."}
          </p>
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            {scope.facts.map((fact) => (
              <li key={fact.id}>{fact.text}</li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

/**
 * Long-term memory: the switch, then global memory (which you may preset and edit), then what
 * the agent remembers about each person and conversation (view-only; the agent manages it).
 */
export function MemoryTab({ agent }: { agent: NewioAgent }) {
  const client = useNewioClient();
  const revision = useNewio((state) => state.revision.memory[agent.id] ?? 0);
  const { data: memory, reload } = useLoad(
    async () => (client ? await client.memory(agent.id) : null),
    [agent.id, revision],
  );
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
      reload();
    } catch (err) {
      setError((err as Error).message);
      throw err;
    }
  };

  if (!client) return null;

  return (
    <div className="mx-auto w-full max-w-2xl space-y-8 px-6 py-8">
      <section className="flex items-center justify-between gap-6 rounded-xl border p-5">
        <span>
          <span className="flex items-center gap-2 font-medium">
            Long-term memory
            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold tracking-wider text-muted-foreground">
              EXPERIMENTAL
            </span>
          </span>
          <span className="block text-sm text-muted-foreground">
            Let the agent remember facts across conversations. Off by default. Takes effect after
            you restart the agent.
          </span>
        </span>
        <Switch
          checked={agent.memory_enabled}
          onCheckedChange={(checked) =>
            void run(() => client.updateAgent(agent.id, { memory_enabled: checked })).catch(
              () => {},
            )
          }
        />
      </section>

      <p className="text-sm text-muted-foreground">
        The most relevant memory your agent carries across conversations. The agent manages this
        itself, and you can edit its global summary and facts below.
      </p>

      <section className="space-y-3">
        <h3 className="font-semibold">Global</h3>
        <Editable
          text={memory?.global.summary ?? ""}
          placeholder="No summary yet — click to add."
          onSave={(text) => run(() => client.setMemorySummary(agent.id, text))}
        />
        <div className="flex items-center justify-between pt-2">
          <p className="text-sm font-medium text-muted-foreground">Facts</p>
          <Button size="sm" variant="ghost" onClick={() => setAdding(true)}>
            <Plus className="size-4" /> Add fact
          </Button>
        </div>
        {adding && (
          <Editable
            text=""
            placeholder="A durable fact"
            startEditing
            onCancel={() => setAdding(false)}
            onSave={(text) =>
              run(() => client.addMemoryFact(agent.id, text)).then(() => setAdding(false))
            }
          />
        )}
        {memory?.global.facts.map((fact) => (
          <Editable
            key={fact.id}
            text={fact.text}
            onSave={(text) => run(() => client.updateMemoryFact(agent.id, fact.id, text))}
            onDelete={() => run(() => client.deleteMemoryFact(agent.id, fact.id))}
          />
        ))}
        {memory && memory.global.facts.length === 0 && !adding && (
          <p className="text-sm text-muted-foreground">No global facts yet.</p>
        )}
      </section>

      {memory && memory.users.length > 0 && (
        <section className="space-y-3">
          <h3 className="font-semibold">People</h3>
          <ul className="space-y-2">
            {memory.users.map((scope) => (
              <ReadOnlyScope key={scope.scope_key} scope={scope} />
            ))}
          </ul>
        </section>
      )}

      {memory && memory.conversations.length > 0 && (
        <section className="space-y-3">
          <h3 className="font-semibold">Conversations</h3>
          <ul className="space-y-2">
            {memory.conversations.map((scope) => (
              <ReadOnlyScope key={scope.scope_key} scope={scope} />
            ))}
          </ul>
        </section>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
