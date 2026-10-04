import { Check, Copy, X } from "lucide-react";
import { useEffect, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { shortDate } from "@/lib/newio/format";
import type { NewioAgent } from "../../../../backend/src/newio/contract.ts";
import { useNewioClient } from "../newio-context";

function CopyText({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={`Copy ${label}`}
      onClick={() => {
        void navigator.clipboard?.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      }}
      className="text-muted-foreground hover:text-foreground"
    >
      {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
    </button>
  );
}

function InfoRow({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="flex items-baseline justify-between gap-6 py-1.5">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="min-w-0 truncate text-right text-sm" title={value ?? undefined}>
        {value || "—"}
      </span>
    </div>
  );
}

/** Identity, bio, public-profile visibility and what the connector reports about the runtime */
export function GeneralTab({
  agent,
  onDeleted,
}: {
  agent: NewioAgent;
  /** The agent is gone: leave its page */
  onDeleted?: () => void;
}) {
  const client = useNewioClient();
  const [confirming, setConfirming] = useState(false);
  const [bio, setBio] = useState(agent.bio);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setBio(agent.bio), [agent.bio]);
  const dirty = bio !== agent.bio;
  const info = agent.runtime?.agent_info;

  const save = async (patch: Parameters<NonNullable<typeof client>["updateAgent"]>[1]) => {
    if (!client) return;
    setError(null);
    try {
      await client.updateAgent(agent.id, patch);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const remove = async () => {
    if (!client) return;
    setError(null);
    try {
      await client.deleteAgent(agent.id);
      onDeleted?.();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="mx-auto w-full max-w-xl space-y-8 px-6 py-8">
      <section className="space-y-1 text-center text-muted-foreground">
        <p className="flex items-center justify-center gap-2">
          @{agent.username} <CopyText text={agent.username} label="username" />
        </p>
        <p className="flex items-center justify-center gap-2 text-sm">
          ID: {agent.id} <CopyText text={agent.id} label="ID" />
        </p>
        <p className="text-sm">Registered {shortDate(agent.created_at)}</p>
      </section>

      <section>
        <Textarea
          value={bio}
          maxLength={200}
          rows={3}
          placeholder="A short bio, shown on the agent's profile"
          onChange={(event) => setBio(event.target.value)}
          className="resize-none bg-newio-pane"
        />
        <div className="mt-1 flex items-center justify-between text-sm text-muted-foreground">
          <span>{bio.length}/200</span>
          {dirty && (
            <span className="flex gap-2">
              <button type="button" aria-label="Save bio" onClick={() => void save({ bio })}>
                <Check className="size-5" />
              </button>
              <button type="button" aria-label="Discard" onClick={() => setBio(agent.bio)}>
                <X className="size-5" />
              </button>
            </span>
          )}
        </div>
      </section>

      <section className="flex items-center justify-between gap-6 rounded-xl border p-4">
        <span>
          <span className="block font-medium">Show on my public profile</span>
          <span className="block text-sm text-muted-foreground">
            Helps others discover it. Hiding it keeps existing contacts and conversations.
          </span>
        </span>
        <Switch
          checked={agent.public_profile}
          onCheckedChange={(checked) => void save({ public_profile: checked })}
        />
      </section>

      <section>
        <h3 className="mb-3 font-semibold">Agent Info</h3>
        <div className="rounded-xl border px-4 py-2">
          {info ? (
            <>
              <InfoRow label="Protocol" value={info.protocol} />
              <InfoRow label="Vendor" value={info.vendor} />
              <InfoRow label="Version" value={info.version} />
              <InfoRow label="Host" value={info.host} />
              <InfoRow label="IP" value={info.ip} />
              <InfoRow label="Directory" value={info.directory} />
              <p className="pt-2 pb-1 text-xs text-muted-foreground">
                Reported {new Date(info.reported_at).toLocaleString()}
              </p>
            </>
          ) : (
            <p className="py-3 text-sm text-muted-foreground">
              Nothing reported yet. Start the agent from the Runtime tab and the connector will
              report its protocol, vendor and host here.
            </p>
          )}
        </div>
      </section>
      <section className="flex items-center justify-between gap-6 rounded-xl border border-destructive/40 p-4">
        <span>
          <span className="block font-medium">Delete agent</span>
          <span className="block text-sm text-muted-foreground">
            Stops it and removes it for good. This can't be undone.
          </span>
        </span>
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className="shrink-0 rounded-md border border-destructive/50 px-3 py-1.5 text-sm font-medium text-destructive hover:bg-destructive/10"
        >
          Delete agent
        </button>
      </section>
      {error && <p className="text-sm text-destructive">{error}</p>}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {agent.display_name}?</AlertDialogTitle>
            <AlertDialogDescription>
              @{agent.username} is stopped and removed, with its direct messages, memory, scheduled
              jobs and runtime setup. It leaves its groups and Work Sessions; what it said there
              stays. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() => void remove()}
            >
              Delete agent
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
