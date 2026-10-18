import {
  BrainCircuit,
  Cpu,
  Eye,
  HardDrive,
  Palette,
  RefreshCw,
  Shrink,
  StopCircle,
} from "lucide-react";
import type { ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { NewioClient } from "@/lib/newio/api";
import { cn } from "@/lib/utils";
import type {
  AgentControl,
  NewioAgent,
  NewioConversation,
  NewioMember,
  NotifyLevel,
} from "../../../../backend/src/newio/contract.ts";
import { routeKey } from "../../../../backend/src/newio/routing.ts";
import { useNewio, useNewioClient } from "../newio-context";

const NOTIFY_LABELS: Record<NotifyLevel, string> = {
  all: "all",
  mentions: "mentions",
  none: "none",
};

function Value({ children }: { children: ReactNode }) {
  return <span className="ml-auto pl-4 text-xs text-muted-foreground">{children}</span>;
}

interface AgentControlProps {
  agent: NewioMember;
  conversation: NewioConversation;
  children: ReactNode;
  onPeek?: () => void;
}

/**
 * The agent control menu: open it from your agent's avatar in a conversation header, or from
 * the header's "+N" list once a group has more agents than fit. It acts on the session serving
 * this conversation — interrupt, context, model, mode, rotating, compacting, updating memory —
 * and on how the agent takes part here (visibility, send, notifications).
 */
export function AgentControlMenu({ agent, conversation, children, onPeek }: AgentControlProps) {
  const client = useNewioClient();
  const account = useNewio((state) => state.agents[agent.id]);
  if (!client || !account) return <>{children}</>;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={`Control ${agent.display_name}`} className="rounded-xl">
          {children}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="newio-theme w-72">
        <AgentControlItems
          agent={agent}
          conversation={conversation}
          client={client}
          account={account}
          onPeek={onPeek}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The same menu as a submenu of another dropdown, opened from a row showing `children`. An agent
 * that isn't yours (or not loaded yet) is just that row, with nothing to open.
 */
export function AgentControlSubmenu({ agent, conversation, children, onPeek }: AgentControlProps) {
  const client = useNewioClient();
  const account = useNewio((state) => state.agents[agent.id]);
  if (!client || !account) {
    return (
      <DropdownMenuLabel className="flex items-center gap-2 font-normal">
        {children}
      </DropdownMenuLabel>
    );
  }
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>{children}</DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="newio-theme w-72">
        <AgentControlItems
          agent={agent}
          conversation={conversation}
          client={client}
          account={account}
          onPeek={onPeek}
        />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

function AgentControlItems({
  agent,
  conversation,
  client,
  account,
  onPeek,
}: Omit<AgentControlProps, "children"> & { client: NewioClient; account: NewioAgent }) {
  const live = useNewio((state) => state.agentLive[agent.id]);
  const mode = account?.runtime?.session_mode ?? "chat-shared";
  const key = routeKey(mode, {
    kind: "message",
    conversation: {
      id: conversation.id,
      kind: conversation.kind,
      working_dir: conversation.working_dir,
    },
  });
  const session = live?.sessions.find((s) => s.route_key === key);
  const online = account?.runtime?.status === "running";
  const context = session?.context;
  const percent = context && context.size > 0 ? Math.round((context.used / context.size) * 100) : 0;

  const control = (command: AgentControl) => {
    void client.controlAgent(agent.id, command).catch(() => {});
  };
  const member = (patch: Parameters<typeof client.setAgentMembership>[2]) => {
    void client.setAgentMembership(conversation.id, agent.username, patch).catch(() => {});
  };
  const where = { conversation_id: conversation.id };
  const modelName =
    session?.model?.options.find((o) => o.value === session.model?.current)?.name ??
    session?.model?.current ??
    "Default";
  const modeName =
    session?.mode?.options.find((o) => o.value === session.mode?.current)?.name ??
    session?.mode?.current ??
    "Default";

  return (
    <>
      <DropdownMenuLabel className="flex items-center gap-2 py-2 text-[15px]">
        <span
          className={cn(
            "size-2.5 rounded-full",
            online ? "bg-emerald-500" : "bg-muted-foreground/40",
          )}
        />
        <span className="truncate">{agent.display_name}</span>
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        disabled={!online}
        onSelect={() => control({ action: "interrupt", ...where })}
      >
        <StopCircle /> Interrupt
      </DropdownMenuItem>

      <DropdownMenuSub>
        <DropdownMenuSubTrigger disabled={!online}>
          <HardDrive className="mr-2 size-4 text-muted-foreground" /> Context
          <Value>{percent}%</Value>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="newio-theme w-56">
          <DropdownMenuLabel className="font-normal text-muted-foreground">
            {context
              ? `${context.used.toLocaleString()} of ${context.size.toLocaleString()} tokens`
              : "Nothing reported yet"}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => control({ action: "new_session", ...where })}>
            <RefreshCw /> Start new session
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!session?.commands.includes("compact")}
            onSelect={() => control({ action: "compact", ...where })}
          >
            <Shrink /> Compact
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!account.memory_enabled}
            onSelect={() => control({ action: "update_memory", ...where })}
          >
            <BrainCircuit /> Update memory now
          </DropdownMenuItem>
        </DropdownMenuSubContent>
      </DropdownMenuSub>

      <DropdownMenuSub>
        <DropdownMenuSubTrigger disabled={!session?.model?.options.length}>
          <Cpu className="mr-2 size-4 text-muted-foreground" /> Model
          <Value>{modelName}</Value>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="newio-theme max-h-80 overflow-y-auto">
          <DropdownMenuRadioGroup
            value={session?.model?.current ?? ""}
            onValueChange={(value) => control({ action: "set_model", value, ...where })}
          >
            {session?.model?.options.map((option) => (
              <DropdownMenuRadioItem key={option.value} value={option.value}>
                {option.name}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>

      <DropdownMenuSub>
        <DropdownMenuSubTrigger disabled={!session?.mode?.options.length}>
          <Palette className="mr-2 size-4 text-muted-foreground" /> Mode
          <Value>{modeName}</Value>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="newio-theme">
          <DropdownMenuRadioGroup
            value={session?.mode?.current ?? ""}
            onValueChange={(value) => control({ action: "set_mode", value, ...where })}
          >
            {session?.mode?.options.map((option) => (
              <DropdownMenuRadioItem key={option.value} value={option.value}>
                {option.name}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>

      <DropdownMenuSeparator />
      <DropdownMenuCheckboxItem
        checked={agent.show_tool_calls}
        onCheckedChange={(checked) => member({ show_tool_calls: checked })}
      >
        Show Tool Calls
      </DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem
        checked={agent.show_thoughts}
        onCheckedChange={(checked) => member({ show_thoughts: checked })}
      >
        Show Thoughts
      </DropdownMenuCheckboxItem>
      {conversation.kind !== "dm" && (
        <>
          <DropdownMenuCheckboxItem
            checked={agent.can_send}
            onCheckedChange={(checked) => member({ can_send: checked })}
          >
            Can Send Messages
          </DropdownMenuCheckboxItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <span className="w-6" /> Notifications
              <Value>{NOTIFY_LABELS[agent.notify]}</Value>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="newio-theme">
              <DropdownMenuRadioGroup
                value={agent.notify}
                onValueChange={(value) => member({ notify: value as NotifyLevel })}
              >
                <DropdownMenuRadioItem value="all">All messages</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="mentions">Only @mentions</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="none">Nothing</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </>
      )}
      {onPeek && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onPeek}>
            <Eye /> Peek
          </DropdownMenuItem>
        </>
      )}
    </>
  );
}
