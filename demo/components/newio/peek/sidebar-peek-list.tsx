import { ChevronRight, Eye } from "lucide-react";
import { useEffect, useState } from "react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { runtimeStatus } from "@/lib/newio/agent-types";
import { createNewioClient } from "@/lib/newio/api";
import { openPeek, peekUrl } from "@/lib/newio/open-peek";
import { readAccountId } from "@/lib/newio/session";
import { cn } from "@/lib/utils";
import type { NewioAgent } from "../../../../backend/src/newio/contract.ts";

const REFRESH_MS = 15_000;

/**
 * Peek from anywhere in the demo: the signed-in Newio account's agents, each a click away from
 * its Peek window. Newio's desktop app has this in its macOS dock menu; here it lives in the
 * sidebar. Shows nothing until you've signed in to Newio and own an agent.
 */
export function SidebarPeekList() {
  const [agents, setAgents] = useState<NewioAgent[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      const accountId = readAccountId();
      if (!accountId) {
        setAgents([]);
        return;
      }
      createNewioClient(accountId)
        .agents()
        .then(
          (res) => !cancelled && setAgents(res.agents),
          () => !cancelled && setAgents([]),
        );
    };
    load();
    // Signing in, or registering an agent, happens elsewhere: check again now and then
    const timer = setInterval(load, REFRESH_MS);
    window.addEventListener("focus", load);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener("focus", load);
    };
  }, []);

  if (agents.length === 0) return null;

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="group/peek">
      <SidebarGroup>
        <SidebarGroupLabel asChild>
          <CollapsibleTrigger className="flex w-full items-center gap-1.5">
            <Eye className="size-3.5" />
            Newio Peek
            <ChevronRight className="ml-auto size-3.5 transition-transform group-data-[state=open]/peek:rotate-90" />
          </CollapsibleTrigger>
        </SidebarGroupLabel>
        <CollapsibleContent>
          <SidebarMenu>
            {agents.map((agent) => {
              const status = runtimeStatus(agent.runtime?.status);
              return (
                <SidebarMenuItem key={agent.id}>
                  <SidebarMenuButton
                    title={`Peek — ${agent.display_name} (${status.label})`}
                    onClick={() => {
                      // Blocked popup: a new tab is still a separate, read-only Peek
                      if (!openPeek(agent.id)) window.open(peekUrl(agent.id), "_blank");
                    }}
                  >
                    <span className={cn("size-2 shrink-0 rounded-full", status.tone)} />
                    <span className="truncate">{agent.display_name}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </CollapsibleContent>
      </SidebarGroup>
    </Collapsible>
  );
}
