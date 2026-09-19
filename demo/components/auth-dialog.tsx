import type { AuthMethod } from "@agentclientprotocol/sdk";
import { KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";

/** Lets the user pick one of the agent's auth methods when it asks for authentication. */
export function AuthDialog({
  agentName,
  methods,
  open,
  onOpenChange,
  onSelect,
  pendingMethodId,
}: {
  agentName: string;
  methods: AuthMethod[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (methodId: string) => void;
  pendingMethodId: string | null;
}) {
  // Terminal methods run the agent as a TUI, which a browser client can't do
  const usable = methods.filter((m) => !("type" in m && m.type === "terminal"));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="size-4 text-muted-foreground" aria-hidden="true" />
            Sign in to {agentName}
          </DialogTitle>
          <DialogDescription>
            The agent needs you to sign in before it can start a session.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          {usable.map((method) => (
            <Button
              key={method.id}
              variant="outline"
              className="h-auto justify-start gap-3 px-3 py-2 text-left whitespace-normal"
              disabled={pendingMethodId !== null}
              onClick={() => onSelect(method.id)}
            >
              {pendingMethodId === method.id && <Spinner className="shrink-0" />}
              <span className="min-w-0">
                <span className="block text-sm font-medium">{method.name}</span>
                {method.description && (
                  <span className="block text-xs font-normal text-muted-foreground">
                    {method.description}
                  </span>
                )}
              </span>
            </Button>
          ))}
        </div>
        {pendingMethodId && (
          <p className="text-xs text-muted-foreground">
            Complete the sign-in in the browser window that opened. The URL is also printed in the
            agent's terminal.
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
