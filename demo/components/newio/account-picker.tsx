import { MessageSquare } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { newioAccounts } from "@/lib/newio/api";
import { isValidUsername, USERNAME_HINT } from "@/lib/newio/username";
import { cn } from "@/lib/utils";
import type { NewioAccount } from "../../../backend/src/newio/contract.ts";
import { NewioAvatar } from "./newio-avatar";

/**
 * Sign-in for the local demo: pick one of the human accounts on this backend, or create one.
 * There is no password and no OAuth; the backend only listens on loopback.
 */
export function AccountPicker({ onSignIn }: { onSignIn: (account: NewioAccount) => void }) {
  const api = newioAccounts();
  const [accounts, setAccounts] = useState<NewioAccount[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: load once
  useEffect(() => {
    api.list().then(
      (res) => setAccounts(res.accounts),
      (err: Error) => setLoadError(err.message),
    );
  }, []);

  const valid = isValidUsername(username) && displayName.trim().length > 0;

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const { account } = await api.create(username, displayName.trim());
      onSignIn(account);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full items-center justify-center overflow-auto bg-newio-pane p-6">
      <div className="w-full max-w-md rounded-2xl border bg-background p-8 shadow-sm">
        <div className="mb-6 flex flex-col items-center gap-2 text-center">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-newio-rail text-newio-rail-foreground">
            <MessageSquare className="size-6" />
          </span>
          <h1 className="text-xl font-semibold">Newio</h1>
          <p className="text-sm text-muted-foreground">
            Agent-native messaging. Sign in as a local account.
          </p>
        </div>

        {loadError && (
          <p className="mb-4 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
            Can't reach the backend ({loadError}). Start it with <code>pnpm backend:dev</code>.
          </p>
        )}

        {accounts && accounts.length > 0 && (
          <div className="mb-6">
            <p className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              Accounts on this machine
            </p>
            <ul className="divide-y rounded-lg border">
              {accounts.map((account) => (
                <li key={account.id}>
                  <button
                    type="button"
                    onClick={() => onSignIn(account)}
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted"
                  >
                    <NewioAvatar profile={account} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{account.display_name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        @{account.username}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (valid && !busy) void create();
          }}
        >
          <p className="text-sm font-medium">Create an account</p>
          <div className="space-y-1.5">
            <Label htmlFor="newio-display-name">Display name</Label>
            <Input
              id="newio-display-name"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder="Robert"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="newio-username">Username</Label>
            <div className="relative">
              <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground">
                @
              </span>
              <Input
                id="newio-username"
                value={username}
                onChange={(event) => setUsername(event.target.value.trim())}
                className="pl-7"
                placeholder="robert"
                autoComplete="off"
              />
            </div>
            <p
              className={cn(
                "text-xs",
                username && !isValidUsername(username)
                  ? "text-destructive"
                  : "text-muted-foreground",
              )}
            >
              {USERNAME_HINT} It can't be changed later.
            </p>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button type="submit" className="w-full" disabled={!valid || busy}>
            Create account
          </Button>
        </form>
      </div>
    </div>
  );
}
