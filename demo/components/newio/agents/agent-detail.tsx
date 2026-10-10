import { Camera, Check, Pencil, X } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import type { AgentTab } from "@/lib/newio/route";
import { cn } from "@/lib/utils";
import type { NewioAgent } from "../../../../backend/src/newio/contract.ts";
import { NewioAvatar } from "../newio-avatar";
import { useNewioClient } from "../newio-context";
import { ConversationsTab } from "./conversations-tab";
import { FriendRequestsTab, useAgentRequestCount } from "./friend-requests-tab";
import { GeneralTab } from "./general-tab";
import { MemoryTab } from "./memory-tab";
import { RuntimeTab } from "./runtime-tab";

/** What the backend accepts for an avatar (backend/src/routes/newio/avatars.ts) */
const AVATAR_TYPES = "image/png,image/jpeg,image/webp,image/gif";
const AVATAR_BYTES = 2 * 1024 * 1024;

const TABS: Array<{ id: AgentTab; label: string }> = [
  { id: "general", label: "General" },
  { id: "conversations", label: "Conversations" },
  { id: "memory", label: "Memory" },
  { id: "friend-requests", label: "Friend Requests" },
  { id: "runtime", label: "Runtime" },
];

/**
 * One agent in the Agents panel: avatar, editable name, @username, the header's actions (Peek)
 * and the tabs. Newio's four tabs plus Runtime, which stands in for its CLI.
 */
export function AgentDetail({
  agent,
  tab,
  onTab,
  actions,
  onDeleted,
}: {
  agent: NewioAgent;
  tab: AgentTab;
  onTab: (tab: AgentTab) => void;
  /** The header's right side, where Peek goes */
  actions?: ReactNode;
  onDeleted?: () => void;
}) {
  const client = useNewioClient();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(agent.display_name);
  const requests = useAgentRequestCount(agent);

  const rename = async () => {
    setEditing(false);
    const next = name.trim();
    if (client && next && next !== agent.display_name) {
      await client.updateAgent(agent.id, { display_name: next });
    }
  };

  const picker = useRef<HTMLInputElement>(null);
  const [avatarError, setAvatarError] = useState<string | null>(null);

  const changeAvatar = async (file: File | null) => {
    if (!client) return;
    setAvatarError(null);
    try {
      if (!file) await client.removeAgentAvatar(agent.id);
      else if (file.size > AVATAR_BYTES) setAvatarError("An avatar can be at most 2 MB");
      else await client.uploadAgentAvatar(agent.id, file);
    } catch (error) {
      setAvatarError((error as Error).message);
    }
  };

  return (
    <div className="flex h-full min-w-0 flex-col">
      <header className="flex items-start gap-5 px-8 pt-6">
        <div className="relative">
          <NewioAvatar profile={agent} size="xl" />
          <button
            type="button"
            aria-label="Change avatar"
            onClick={() => picker.current?.click()}
            className="absolute -right-1 -bottom-1 flex size-8 items-center justify-center rounded-full bg-newio-accent text-newio-accent-foreground ring-4 ring-background"
          >
            <Camera className="size-4" />
          </button>
          <input
            ref={picker}
            type="file"
            accept={AVATAR_TYPES}
            aria-label="Avatar image"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              // Cleared so picking the same file again still fires
              event.target.value = "";
              if (file) void changeAvatar(file);
            }}
          />
        </div>
        <div className="min-w-0 flex-1 pt-2">
          {editing ? (
            <form
              className="flex items-center gap-1"
              onSubmit={(event) => {
                event.preventDefault();
                void rename();
              }}
            >
              <input
                // biome-ignore lint/a11y/noAutofocus: the user just asked to rename
                autoFocus
                value={name}
                maxLength={60}
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => event.key === "Escape" && setEditing(false)}
                className="min-w-0 rounded border bg-background px-2 py-0.5 text-2xl font-semibold outline-none focus:ring-2 focus:ring-ring"
              />
              <button type="submit" aria-label="Save name" className="p-1 text-muted-foreground">
                <Check className="size-5" />
              </button>
              <button
                type="button"
                aria-label="Cancel"
                onClick={() => setEditing(false)}
                className="p-1 text-muted-foreground"
              >
                <X className="size-5" />
              </button>
            </form>
          ) : (
            <h2 className="flex items-center gap-2 text-2xl font-semibold">
              <span className="truncate">{agent.display_name}</span>
              <button
                type="button"
                aria-label="Rename agent"
                onClick={() => {
                  setName(agent.display_name);
                  setEditing(true);
                }}
                className="text-muted-foreground hover:text-foreground"
              >
                <Pencil className="size-4" />
              </button>
            </h2>
          )}
          <p className="text-muted-foreground">@{agent.username}</p>
          {agent.avatar_url && (
            <button
              type="button"
              onClick={() => void changeAvatar(null)}
              className="text-sm text-muted-foreground hover:text-foreground"
            >
              Remove avatar
            </button>
          )}
          {avatarError && (
            <p role="alert" className="text-sm text-destructive">
              {avatarError}
            </p>
          )}
        </div>
        <div className="pt-3">{actions}</div>
      </header>

      {/* Five tabs don't fit a narrow screen: there the strip scrolls sideways */}
      <div
        role="tablist"
        className="mt-5 flex gap-1 border-b px-8 max-md:overflow-x-auto max-md:overflow-y-hidden max-md:whitespace-nowrap"
      >
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => onTab(id)}
            className={cn(
              "-mb-px flex items-center gap-2 border-b-2 px-4 py-3 text-[15px] transition-colors",
              tab === id
                ? "border-newio-accent font-medium text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
            {id === "friend-requests" && requests > 0 && (
              <span className="min-w-5 rounded-full bg-newio-accent px-1.5 text-center text-xs leading-5 text-newio-accent-foreground">
                {requests}
              </span>
            )}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "general" && <GeneralTab agent={agent} onDeleted={onDeleted} />}
        {tab === "conversations" && <ConversationsTab agent={agent} />}
        {tab === "memory" && <MemoryTab agent={agent} />}
        {tab === "friend-requests" && <FriendRequestsTab agent={agent} />}
        {tab === "runtime" && <RuntimeTab agent={agent} />}
      </div>
    </div>
  );
}
