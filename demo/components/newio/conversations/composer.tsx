import { Paperclip, SendHorizontal, X } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { fileSize } from "@/lib/newio/format";
import { activeMention, completeMention } from "@/lib/newio/mentions";
import { cn } from "@/lib/utils";
import type { NewioConversation, NewioMember } from "../../../../backend/src/newio/contract.ts";
import { NewioAvatar } from "../newio-avatar";

const MAX_FILES = 5;
const MAX_BYTES = 20 * 1024 * 1024;

/**
 * Newio's message box: paperclip, "Type a message…", send. Enter sends, Shift+Enter breaks the
 * line, `@` opens a picker of the conversation's members, and up to five files ride along.
 */
export function Composer({
  conversation,
  viewerId,
  onSend,
  disabledReason,
  status,
}: {
  conversation: NewioConversation;
  viewerId: string;
  onSend: (body: string, files: File[]) => Promise<void>;
  /** Shown instead of the box when the viewer can't send */
  disabledReason?: string | null;
  /** The line under the box: "Alex Claude (Coder) is working" */
  status?: React.ReactNode;
}) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const [highlight, setHighlight] = useState(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  const candidates = useMemo(() => {
    if (!mention) return [];
    const q = mention.query.toLowerCase();
    const members = conversation.members
      .filter((member) => member.id !== viewerId)
      .filter(
        (member) =>
          member.username.toLowerCase().startsWith(q) ||
          member.display_name.toLowerCase().includes(q),
      )
      .slice(0, 6);
    const everyone =
      conversation.kind !== "dm" && "everyone".startsWith(q)
        ? [{ id: "everyone", username: "everyone", display_name: "Everyone in this conversation" }]
        : [];
    return [...members, ...everyone] as Array<{
      id: string;
      username: string;
      display_name: string;
      kind?: NewioMember["kind"];
      avatar_url?: string | null;
    }>;
  }, [mention, conversation, viewerId]);

  const updateMention = (value: string, caret: number) => {
    setMention(activeMention(value, caret));
    setHighlight(0);
  };

  // Where the caret goes once a completed mention is on screen; set before the next keystroke
  const caretAfter = useRef<number | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once the new text is rendered
  useLayoutEffect(() => {
    if (caretAfter.current === null || !input.current) return;
    input.current.setSelectionRange(caretAfter.current, caretAfter.current);
    caretAfter.current = null;
  }, [text]);

  const pick = (username: string) => {
    if (!mention) return;
    const next = completeMention(text, mention, username);
    caretAfter.current = next.caret;
    setText(next.text);
    setMention(null);
    input.current?.focus();
  };

  const submit = async () => {
    const body = text.trim();
    if (!body && files.length === 0) return;
    const sending = files;
    setText("");
    setFiles([]);
    setError(null);
    try {
      await onSend(body, sending);
    } catch (err) {
      setError((err as Error).message);
      setText((current) => current || body);
    }
  };

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const added = [...list];
    const tooBig = added.find((file) => file.size > MAX_BYTES);
    if (tooBig) setError(`${tooBig.name} is over 20 MB`);
    setFiles((current) =>
      [...current, ...added.filter((file) => file.size <= MAX_BYTES)].slice(0, MAX_FILES),
    );
  };

  if (disabledReason) {
    return (
      <div className="border-t px-6 py-4">
        <p className="rounded-lg bg-muted px-4 py-3 text-center text-sm text-muted-foreground">
          {disabledReason}
        </p>
        {status && <div className="mt-2 text-xs text-muted-foreground">{status}</div>}
      </div>
    );
  }

  return (
    <div className="relative border-t px-6 py-3">
      {mention && candidates.length > 0 && (
        <ul className="absolute bottom-full left-16 mb-1 w-72 overflow-hidden rounded-lg border bg-popover py-1 shadow-lg">
          {candidates.map((candidate, index) => (
            <li key={candidate.id}>
              <button
                type="button"
                onMouseDown={(event) => {
                  event.preventDefault();
                  pick(candidate.username);
                }}
                className={cn(
                  "flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm",
                  index === highlight && "bg-muted",
                )}
              >
                {candidate.kind ? (
                  <NewioAvatar
                    profile={{
                      ...candidate,
                      kind: candidate.kind,
                      avatar_url: candidate.avatar_url ?? null,
                    }}
                    size="xs"
                  />
                ) : (
                  <span className="size-6" />
                )}
                <span className="truncate">{candidate.display_name}</span>
                <span className="ml-auto truncate text-xs text-muted-foreground">
                  @{candidate.username}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {files.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-2 pl-11">
          {files.map((file, index) => (
            <span
              key={`${file.name}-${file.size}-${file.lastModified}`}
              className="flex items-center gap-1.5 rounded-md border bg-muted/50 px-2 py-1 text-xs"
            >
              <span className="max-w-40 truncate">{file.name}</span>
              <span className="text-muted-foreground">{fileSize(file.size)}</span>
              <button
                type="button"
                aria-label={`Remove ${file.name}`}
                onClick={() => setFiles(files.filter((_, i) => i !== index))}
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="flex items-end gap-3">
        <button
          type="button"
          aria-label="Attach files"
          onClick={() => picker.current?.click()}
          disabled={files.length >= MAX_FILES}
          className="mb-1.5 rounded-md p-1.5 text-muted-foreground hover:text-foreground disabled:opacity-40"
        >
          <Paperclip className="size-5" />
        </button>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            addFiles(event.target.files);
            event.target.value = "";
          }}
        />
        <textarea
          ref={input}
          value={text}
          rows={1}
          placeholder="Type a message..."
          onChange={(event) => {
            setText(event.target.value);
            updateMention(event.target.value, event.target.selectionStart);
          }}
          onClick={(event) => updateMention(text, event.currentTarget.selectionStart)}
          onPaste={(event) => {
            if (event.clipboardData.files.length) {
              event.preventDefault();
              addFiles(event.clipboardData.files);
            }
          }}
          onKeyDown={(event) => {
            if (mention && candidates.length > 0) {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const step = event.key === "ArrowDown" ? 1 : -1;
                setHighlight((highlight + step + candidates.length) % candidates.length);
                return;
              }
              if (event.key === "Enter" || event.key === "Tab") {
                event.preventDefault();
                const chosen = candidates[highlight];
                if (chosen) pick(chosen.username);
                return;
              }
              if (event.key === "Escape") {
                setMention(null);
                return;
              }
            }
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void submit();
            }
          }}
          className="max-h-48 min-h-10 flex-1 resize-none bg-transparent py-2 text-[15px] outline-none field-sizing-content placeholder:text-muted-foreground"
        />
        <button
          type="button"
          aria-label="Send"
          onClick={() => void submit()}
          disabled={!text.trim() && files.length === 0}
          className="mb-0.5 flex size-11 items-center justify-center rounded-xl bg-newio-accent text-newio-accent-foreground transition-opacity disabled:opacity-40"
        >
          <SendHorizontal className="size-5" />
        </button>
      </div>
      {(error || status) && (
        <div className="mt-1 flex items-center gap-3 pl-11 text-xs">
          {status && <span className="text-muted-foreground">{status}</span>}
          {error && <span className="text-destructive">{error}</span>}
        </div>
      )}
    </div>
  );
}
