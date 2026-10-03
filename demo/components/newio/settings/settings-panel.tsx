import { Check, Copy, LogOut } from "lucide-react";
import { useState } from "react";
import { ModeToggle } from "@/components/mode-toggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { shortDate } from "@/lib/newio/format";
import type { NewioAccount } from "../../../../backend/src/newio/contract.ts";
import { NewioAvatar } from "../newio-avatar";
import { useNewioClient } from "../newio-context";

/** The signed-in account: profile, and switching to another local account */
export function SettingsPanel({
  account,
  onAccountChange,
  onSignOut,
}: {
  account: NewioAccount;
  onAccountChange: (account: NewioAccount) => void;
  onSignOut: () => void;
}) {
  const client = useNewioClient();
  const [displayName, setDisplayName] = useState(account.display_name);
  const [bio, setBio] = useState(account.bio);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const dirty = displayName.trim() !== account.display_name || bio !== account.bio;

  const save = async () => {
    if (!client) return;
    setError(null);
    try {
      const { account: next } = await client.updateMe({ display_name: displayName.trim(), bio });
      onAccountChange(next);
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="mx-auto w-full max-w-xl space-y-8 px-6 py-8">
      <section className="flex items-center gap-4">
        <NewioAvatar profile={account} size="lg" />
        <div className="min-w-0">
          <h2 className="truncate text-xl font-semibold">{account.display_name}</h2>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(account.username);
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            }}
            className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
          >
            @{account.username}
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          </button>
          <p className="text-xs text-muted-foreground">Joined {shortDate(account.created_at)}</p>
        </div>
      </section>

      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="newio-settings-name">Display name</Label>
          <Input
            id="newio-settings-name"
            value={displayName}
            maxLength={60}
            onChange={(event) => setDisplayName(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="newio-settings-bio">Bio</Label>
          <Textarea
            id="newio-settings-bio"
            value={bio}
            maxLength={200}
            onChange={(event) => setBio(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">{bio.length}/200</p>
        </div>
        <p className="text-xs text-muted-foreground">Your username can't be changed once set.</p>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button type="submit" disabled={!dirty || !displayName.trim()}>
          {saved ? "Saved" : "Save"}
        </Button>
      </form>

      <section className="flex items-center justify-between border-t pt-6">
        <span>
          <span className="block font-medium">Appearance</span>
          <span className="block text-sm text-muted-foreground">
            Light, dark, or your system's.
          </span>
        </span>
        <ModeToggle />
      </section>

      <section className="border-t pt-6">
        <p className="mb-3 text-sm text-muted-foreground">
          This is a local demo account: anyone on this machine can sign in as it. Open another
          browser profile to be a second person.
        </p>
        <Button variant="outline" onClick={onSignOut}>
          <LogOut className="size-4" /> Switch account
        </Button>
      </section>
    </div>
  );
}
