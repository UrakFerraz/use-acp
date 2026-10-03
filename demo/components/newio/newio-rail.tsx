import type { LucideIcon } from "lucide-react";
import { Bot, MessageSquare, Settings, Users } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { NewioProfile } from "../../../backend/src/newio/contract.ts";
import { NewioAvatar } from "./newio-avatar";

export type RailItem = "conversations" | "contacts" | "agents" | "settings";

const ITEMS: Array<{ id: RailItem; label: string; icon: LucideIcon }> = [
  { id: "conversations", label: "Conversations", icon: MessageSquare },
  { id: "contacts", label: "Contacts", icon: Users },
  { id: "agents", label: "Agents", icon: Bot },
  { id: "settings", label: "Settings", icon: Settings },
];

/**
 * Newio's teal icon rail. A Peek window passes only Conversations and Contacts (an agent has no
 * Agents or Settings panels of its own) and the agent as `account`.
 */
export function NewioRail({
  active,
  onSelect,
  account,
  items = ["conversations", "contacts", "agents", "settings"],
  badges = {},
  leading,
}: {
  active: RailItem;
  onSelect: (item: RailItem) => void;
  account: NewioProfile;
  items?: RailItem[];
  badges?: Partial<Record<RailItem, number>>;
  /** Above the items: the main view puts the demo sidebar's toggle here */
  leading?: React.ReactNode;
}) {
  return (
    <nav
      aria-label="Newio"
      className="flex w-[68px] shrink-0 flex-col items-center gap-2 bg-newio-rail py-3 text-newio-rail-foreground"
    >
      {leading && <div className="mb-1">{leading}</div>}
      {ITEMS.filter((item) => items.includes(item.id)).map(({ id, label, icon: Icon }) => (
        <Tooltip key={id}>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={label}
              aria-current={active === id ? "page" : undefined}
              onClick={() => onSelect(id)}
              className={cn(
                "relative flex size-11 items-center justify-center rounded-xl transition-colors hover:bg-newio-rail-active",
                active === id && "bg-newio-rail-active",
              )}
            >
              <Icon className="size-[22px]" strokeWidth={1.75} />
              {!!badges[id] && (
                <span className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-rose-500 px-1 text-[10px] leading-4 font-semibold text-white">
                  {badges[id]}
                </span>
              )}
            </button>
          </TooltipTrigger>
          <TooltipContent side="right">{label}</TooltipContent>
        </Tooltip>
      ))}
      <div className="mt-auto" title={`@${account.username}`}>
        <NewioAvatar profile={account} size="md" />
      </div>
    </nav>
  );
}
