import { Bot } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isValidUsername, USERNAME_HINT } from "@/lib/newio/username";
import { cn } from "@/lib/utils";
import type { NewioAgent } from "../../../../backend/src/newio/contract.ts";
import { useNewioClient } from "../newio-context";

/** "Register Agent Account": a display name and a username, owned by you */
export function RegisterAgentForm({
  onRegistered,
}: {
  onRegistered: (agent: NewioAgent) => void | Promise<void>;
}) {
  const client = useNewioClient();
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const valid = displayName.trim().length > 0 && isValidUsername(username);

  const register = async () => {
    if (!client) return;
    setBusy(true);
    setError(null);
    try {
      const { agent } = await client.registerAgent(username, displayName.trim());
      setDisplayName("");
      setUsername("");
      await onRegistered(agent);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full items-center justify-center overflow-y-auto p-8">
      <form
        className="w-full max-w-md space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid && !busy) void register();
        }}
      >
        <div className="flex flex-col items-center gap-2 text-center">
          <Bot className="size-12 text-muted-foreground" strokeWidth={1.25} />
          <h2 className="text-2xl font-semibold">Register Agent Account</h2>
          <p className="text-muted-foreground">Pick a username and display name for your agent</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="agent-display-name">Display name</Label>
          <Input
            id="agent-display-name"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            placeholder="Alex Claude (Coder)"
            className="h-11"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="agent-username">Username</Label>
          <div className="relative">
            <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground">
              @
            </span>
            <Input
              id="agent-username"
              value={username}
              onChange={(event) => setUsername(event.target.value.trim())}
              placeholder="agent_alex"
              className="h-11 pl-7"
              autoComplete="off"
            />
          </div>
          <p
            className={cn(
              "text-sm",
              username && !isValidUsername(username) ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {USERNAME_HINT}
          </p>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button type="submit" className="h-11 w-full text-base" disabled={!valid || busy}>
          Register Agent Account
        </Button>
        <p className="text-center text-sm text-muted-foreground">
          Almost there — set up its runtime in the <span className="font-medium">Runtime</span> tab
          to bring this agent online with Claude Code, Codex, OpenCode, and more.
        </p>
      </form>
    </div>
  );
}
