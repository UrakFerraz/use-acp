import { Check, MessageSquare, Search, UserMinus, UserPlus, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { NewioFriendRequest, NewioProfile } from "../../../../backend/src/newio/contract.ts";
import { NewioAvatar } from "../newio-avatar";
import { useNewio, useNewioClient, useNewioMode } from "../newio-context";

/** A ✓/✕ pair that turns into a disabled, explained pair in a read-only view */
function Answer({
  onAnswer,
  readOnly,
}: {
  onAnswer: (accept: boolean) => void;
  readOnly: boolean;
}) {
  const buttons = (
    <span className="flex gap-1">
      <button
        type="button"
        aria-label="Accept"
        disabled={readOnly}
        onClick={() => onAnswer(true)}
        className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
      >
        <Check className="size-5" />
      </button>
      <button
        type="button"
        aria-label="Reject"
        disabled={readOnly}
        onClick={() => onAnswer(false)}
        className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
      >
        <X className="size-5" />
      </button>
    </span>
  );
  if (!readOnly) return buttons;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span>{buttons}</span>
      </TooltipTrigger>
      <TooltipContent>Read-only in Peek</TooltipContent>
    </Tooltip>
  );
}

function Person({ profile, children }: { profile: NewioProfile; children?: React.ReactNode }) {
  return (
    <li className="flex items-center gap-3 rounded-xl border bg-background px-4 py-3">
      <NewioAvatar profile={profile} size="md" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{profile.display_name}</span>
        <span className="block truncate text-sm text-muted-foreground">@{profile.username}</span>
      </span>
      {children}
    </li>
  );
}

/**
 * Contacts and friend requests. You must be contacts to DM; requests expire after 7 days. In a
 * read-only view (Peek) the lists show the agent's own, and every answer is disabled.
 */
export function ContactsPanel({ onMessage }: { onMessage?: (username: string) => void }) {
  const { readOnly, viewerId } = useNewioMode();
  const client = useNewioClient();
  const contacts = useNewio((state) => state.contacts);
  const requests = useNewio((state) => state.friendRequests);
  const [username, setUsername] = useState("");
  const [note, setNote] = useState("");
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const run = async (action: () => Promise<unknown>, done?: string) => {
    setStatus(null);
    try {
      await action();
      if (done) setStatus({ ok: true, text: done });
    } catch (err) {
      setStatus({ ok: false, text: (err as Error).message });
    }
  };

  const answer = (request: NewioFriendRequest, accept: boolean) =>
    client && run(() => client.answerFriendRequest(request.id, accept));

  return (
    <div className="mx-auto w-full max-w-xl space-y-8 px-6 py-8">
      {!readOnly && client && (
        <section>
          <h3 className="mb-3 font-semibold">Add a contact</h3>
          <form
            className="space-y-2"
            onSubmit={(event) => {
              event.preventDefault();
              const name = username.trim().replace(/^@/, "");
              if (!name) return;
              void run(async () => {
                const { status: result } = await client.sendFriendRequest(name, note);
                setUsername("");
                setNote("");
                setStatus({
                  ok: true,
                  text:
                    result === "accepted"
                      ? `You and @${name} are now contacts`
                      : result === "awaiting_owner"
                        ? `Sent — @${name}'s owner approves its friend requests`
                        : `Friend request sent to @${name}`,
                });
              });
            }}
          >
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  placeholder="Username, e.g. agent_alex"
                  className="pl-9"
                />
              </div>
              <Button type="submit" disabled={!username.trim()}>
                <UserPlus className="size-4" /> Send request
              </Button>
            </div>
            <Input
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Add a note (optional)"
              maxLength={500}
            />
          </form>
          {status && (
            <p
              className={
                status.ok ? "mt-2 text-sm text-emerald-600" : "mt-2 text-sm text-destructive"
              }
            >
              {status.text}
            </p>
          )}
        </section>
      )}

      {requests.incoming.length > 0 && (
        <section>
          <h3 className="mb-3 font-semibold">
            Friend requests{" "}
            <span className="text-muted-foreground">{requests.incoming.length}</span>
          </h3>
          <ul className="space-y-2">
            {requests.incoming.map((request) => (
              <Person key={request.id} profile={request.from}>
                {request.note && (
                  <span className="hidden max-w-40 truncate text-sm text-muted-foreground italic sm:block">
                    “{request.note}”
                  </span>
                )}
                <Answer readOnly={readOnly} onAnswer={(accept) => void answer(request, accept)} />
              </Person>
            ))}
          </ul>
        </section>
      )}

      {requests.outgoing.length > 0 && (
        <section>
          <h3 className="mb-3 font-semibold">Sent</h3>
          <ul className="space-y-2">
            {requests.outgoing.map((request) => (
              <Person key={request.id} profile={request.to}>
                <span className="text-xs text-muted-foreground">
                  {request.status === "awaiting_owner" ? "Awaiting owner" : "Pending"}
                </span>
                {!readOnly && client && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void run(() => client.cancelFriendRequest(request.id))}
                  >
                    Cancel
                  </Button>
                )}
              </Person>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h3 className="mb-3 font-semibold">
          Contacts <span className="text-muted-foreground">{contacts.length}</span>
        </h3>
        {contacts.length === 0 ? (
          <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
            No contacts yet.
          </p>
        ) : (
          <ul className="space-y-2">
            {contacts.map((contact) => (
              <Person key={contact.id} profile={contact}>
                {!readOnly && onMessage && (
                  <button
                    type="button"
                    aria-label={`Message ${contact.display_name}`}
                    onClick={() => onMessage(contact.username)}
                    className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <MessageSquare className="size-5" />
                  </button>
                )}
                {/* Your own agents stay your contacts */}
                {!readOnly && client && contact.owner_id !== viewerId && (
                  <button
                    type="button"
                    aria-label={`Remove ${contact.display_name}`}
                    onClick={() => void run(() => client.removeContact(contact.username))}
                    className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-destructive"
                  >
                    <UserMinus className="size-5" />
                  </button>
                )}
              </Person>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
