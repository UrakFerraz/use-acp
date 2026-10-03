import { Check, MessageSquare, Sparkles, Users } from "lucide-react";
import { useMemo, useState } from "react";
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
import { cn } from "@/lib/utils";
import type { ConversationKind, NewioProfile } from "../../../../backend/src/newio/contract.ts";
import { NewioAvatar } from "../newio-avatar";
import { useNewio, useNewioClient } from "../newio-context";

const KINDS: Array<{ kind: ConversationKind; label: string; icon: typeof Users; hint: string }> = [
  { kind: "dm", label: "Direct message", icon: MessageSquare, hint: "One-on-one with a contact." },
  {
    kind: "group",
    label: "Group",
    icon: Users,
    hint: "A named conversation with people and agents.",
  },
  {
    kind: "work_session",
    label: "Work Session",
    icon: Sparkles,
    hint: "Focused execution with your own agents. No other humans can join.",
  },
];

/** Starts a DM, a group or a Work Session, then opens it */
export function NewConversationDialog({
  open,
  onOpenChange,
  onCreated,
  ownAgents = [],
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (conversationId: string) => void;
  ownAgents?: NewioProfile[];
}) {
  const client = useNewioClient();
  const contacts = useNewio((state) => state.contacts);
  const [kind, setKind] = useState<ConversationKind>("dm");
  const [selected, setSelected] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const pool = useMemo(() => {
    const people =
      kind === "work_session"
        ? ownAgents
        : [...contacts, ...ownAgents.filter((agent) => !contacts.some((c) => c.id === agent.id))];
    const q = query.trim().toLowerCase();
    return people.filter(
      (p) => !q || p.display_name.toLowerCase().includes(q) || p.username.toLowerCase().includes(q),
    );
  }, [kind, contacts, ownAgents, query]);

  const reset = () => {
    setSelected([]);
    setTitle("");
    setQuery("");
    setError(null);
  };

  const toggle = (username: string) => {
    if (kind === "dm") setSelected([username]);
    else
      setSelected((current) =>
        current.includes(username) ? current.filter((u) => u !== username) : [...current, username],
      );
  };

  const valid =
    kind === "dm"
      ? selected.length === 1
      : kind === "work_session"
        ? title.trim().length > 0
        : selected.length > 0;

  const create = async () => {
    if (!client) return;
    setBusy(true);
    setError(null);
    try {
      const { conversation } = await client.createConversation(
        kind,
        selected,
        title.trim() || undefined,
      );
      reset();
      onOpenChange(false);
      onCreated(conversation.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="newio-theme sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New conversation</DialogTitle>
          <DialogDescription>{KINDS.find((k) => k.kind === kind)?.hint}</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-3 gap-2">
          {KINDS.map(({ kind: option, label, icon: Icon }) => (
            <button
              key={option}
              type="button"
              onClick={() => {
                setKind(option);
                setSelected([]);
              }}
              className={cn(
                "flex flex-col items-center gap-1.5 rounded-lg border px-2 py-3 text-sm transition-colors",
                kind === option
                  ? "border-newio-accent bg-newio-mention text-foreground"
                  : "hover:bg-muted",
              )}
            >
              <Icon className="size-5" strokeWidth={1.75} />
              {label}
            </button>
          ))}
        </div>

        {kind !== "dm" && (
          <Input
            placeholder={
              kind === "group" ? "Group name (optional)" : "What is this Work Session for?"
            }
            value={title}
            maxLength={100}
            onChange={(event) => setTitle(event.target.value)}
          />
        )}

        <Input
          placeholder={kind === "work_session" ? "Search your agents" : "Search contacts"}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <ul className="max-h-64 overflow-y-auto rounded-lg border">
          {pool.length === 0 && (
            <li className="px-4 py-6 text-center text-sm text-muted-foreground">
              {kind === "work_session"
                ? "You have no agents yet. Register one in the Agents panel."
                : "No contacts yet. Add someone from Contacts."}
            </li>
          )}
          {pool.map((profile) => {
            const on = selected.includes(profile.username);
            return (
              <li key={profile.id}>
                <button
                  type="button"
                  onClick={() => toggle(profile.username)}
                  className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-muted"
                >
                  <NewioAvatar profile={profile} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {profile.display_name}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      @{profile.username}
                    </span>
                  </span>
                  {on && <Check className="size-4 text-newio-accent" />}
                </button>
              </li>
            );
          })}
        </ul>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!valid || busy} onClick={() => void create()}>
            {kind === "dm" ? "Open DM" : "Create"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
