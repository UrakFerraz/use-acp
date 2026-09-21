import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { WorkspaceFolder } from "@/components/workspace-folder";
import type { AgentConfig } from "@/lib/agents";

/** One agent's details, apart from every other agent's. Sections are added stage by stage. */
export function AgentConfigDialog({
  agent,
  wsUrl,
  customWsUrl,
  onCustomWsUrlChange,
  folder,
  onFolderApply,
  onFolderCheckingChange,
  onClose,
}: {
  /** The agent being configured; the dialog is closed when null */
  agent: AgentConfig | null;
  wsUrl: string;
  customWsUrl: string;
  onCustomWsUrlChange: (url: string) => void;
  /** The folder this agent works in */
  folder: string;
  onFolderApply: (agentId: string, path: string) => void;
  onFolderCheckingChange?: (checking: boolean) => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={agent !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        {agent && (
          <>
            <DialogHeader>
              <DialogTitle>{agent.name}</DialogTitle>
              <DialogDescription>Settings for this agent only.</DialogDescription>
            </DialogHeader>

            <section className="space-y-2" aria-label="Connection">
              <h3 className="text-sm font-medium">Connection</h3>
              {agent.id === "custom" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="wsUrl" className="text-xs">
                    WebSocket URL
                  </Label>
                  <Input
                    id="wsUrl"
                    value={customWsUrl}
                    onChange={(e) => onCustomWsUrlChange(e.target.value)}
                    placeholder="ws://localhost:8000/message"
                    className="bg-background font-mono text-xs"
                  />
                </div>
              ) : (
                <p className="truncate font-mono text-xs text-muted-foreground" title={wsUrl}>
                  {wsUrl}
                </p>
              )}
              <pre className="max-h-32 overflow-auto rounded-md border bg-muted/40 p-2 font-mono text-[11px] whitespace-pre-wrap break-all">
                {agent.command}
              </pre>
            </section>

            <section className="space-y-2" aria-label="Workspace folder">
              <h3 className="text-sm font-medium">Workspace folder</h3>
              {/* Applies to this agent, selected or not: a folder needs no live connection */}
              <WorkspaceFolder
                value={folder}
                label="Where this agent works"
                onApply={(path) => onFolderApply(agent.id, path)}
                onCheckingChange={onFolderCheckingChange}
              />
            </section>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
