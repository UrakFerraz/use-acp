import { AlertCircle, ArrowUp, ChevronRight, Folder, FolderOpen, Home } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { FsApiError, type FsClient, getFsClient } from "@/lib/fs-api";
import {
  addRecent,
  breadcrumbs,
  checkResolved,
  displayFolder,
  folderName,
  readRecent,
  sameFolder,
  storeRecent,
  unverifiedFolder,
} from "@/lib/workspace-folder";
import type { ListFolderResponse } from "../../backend/src/contract.ts";

type Feedback =
  | { kind: "none" }
  | { kind: "checking" }
  | { kind: "error"; message: string }
  // The backend could not be reached, so the folder was accepted without being looked at
  | { kind: "unchecked" };

const NO_FEEDBACK: Feedback = { kind: "none" };

/**
 * Where agents work. The field applies a folder only once the backend confirms it exists and can
 * be read, on Enter or blur rather than per keystroke, so a half-typed path never starts a
 * session. Browse lets you click through the machine's folders instead of typing one.
 */
export function WorkspaceFolder({
  value,
  onApply,
  onCheckingChange,
  label = "Workspace Folder",
  client = getFsClient(),
}: {
  value: string;
  onApply: (path: string) => void;
  /**
   * True while a typed folder is being checked. A session started in that window would still get
   * the old folder, so the caller should hold off starting one.
   */
  onCheckingChange?: (checking: boolean) => void;
  /** What the field is called, so it can say whose folder it is */
  label?: string;
  client?: FsClient;
}) {
  const [draft, setDraft] = useState(value);
  const [feedback, setFeedback] = useState<Feedback>(NO_FEEDBACK);
  const [home, setHome] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[]>(() => readRecent());
  const [browsing, setBrowsing] = useState(false);
  const attempt = useRef(0);

  // Follow the applied folder when something else changes it
  useEffect(() => {
    setDraft(value);
  }, [value]);

  const checking = feedback.kind === "checking";
  useEffect(() => {
    onCheckingChange?.(checking);
  }, [checking, onCheckingChange]);

  // Leaving (the field is remounted per agent) must not leave a check running or the caller waiting on
  // it: a late answer would apply a folder nobody is looking at, and New session would stay held.
  const onCheckingChangeRef = useRef(onCheckingChange);
  onCheckingChangeRef.current = onCheckingChange;
  useEffect(() => {
    return () => {
      attempt.current += 1;
      onCheckingChangeRef.current?.(false);
    };
  }, []);

  const accept = (path: string, unchecked: boolean) => {
    attempt.current += 1;
    onApply(path);
    setDraft(path);
    setFeedback(unchecked ? { kind: "unchecked" } : NO_FEEDBACK);
    setRecent((prev) => {
      const next = addRecent(prev, path);
      storeRecent(next);
      return next;
    });
  };

  const revert = () => {
    attempt.current += 1;
    setDraft(value);
    setFeedback(NO_FEEDBACK);
  };

  const commit = async (input: string) => {
    const trimmed = input.trim();
    if (trimmed === "" || sameFolder(trimmed, value)) {
      revert();
      return;
    }

    const mine = ++attempt.current;
    setFeedback({ kind: "checking" });
    try {
      const resolved = await client.resolve(trimmed);
      if (mine !== attempt.current) return;
      setHome(resolved.home);
      const check = checkResolved(resolved);
      if (check.ok) accept(check.path, false);
      else setFeedback({ kind: "error", message: check.message });
    } catch (error) {
      if (mine !== attempt.current) return;
      // The backend answered and said no: that is a verdict on the path
      if (error instanceof FsApiError) {
        setFeedback({ kind: "error", message: error.message });
        return;
      }
      // It did not answer. An absolute path is still usable, and the agent will validate it
      const fallback = unverifiedFolder(trimmed);
      if (fallback) accept(fallback, true);
      else {
        setFeedback({
          kind: "error",
          message:
            "The backend is unreachable, so this path cannot be checked. Enter a path starting with /.",
        });
      }
    }
  };

  const others = recent.filter((path) => !sameFolder(path, value));

  return (
    <div className="space-y-1.5 pt-1">
      <Label htmlFor="cwd" className="text-xs">
        {label}
      </Label>
      <div className="flex gap-1.5">
        <Input
          id="cwd"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            if (feedback.kind !== "checking") setFeedback(NO_FEEDBACK);
          }}
          onBlur={() => void commit(draft)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void commit(draft);
            if (e.key === "Escape") revert();
          }}
          placeholder="/absolute/path or ~/project"
          aria-invalid={feedback.kind === "error"}
          spellCheck={false}
          title={value}
          className="bg-background font-mono text-xs"
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-9 shrink-0"
          aria-label="Browse folders"
          title="Browse folders"
          onClick={() => setBrowsing(true)}
        >
          <FolderOpen className="size-4" />
        </Button>
      </div>

      {feedback.kind === "checking" && (
        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Spinner className="size-3" /> Checking…
        </p>
      )}
      {feedback.kind === "error" && (
        <p className="flex items-start gap-1.5 text-[11px] text-destructive" role="alert">
          <AlertCircle className="mt-px size-3 shrink-0" />
          <span className="break-words">{feedback.message}</span>
        </p>
      )}
      {feedback.kind === "unchecked" && (
        <p className="text-[11px] text-warning">
          Not checked: the backend is unreachable. The agent will validate this folder itself.
        </p>
      )}

      {others.length > 0 && (
        <div className="flex flex-wrap gap-1 pt-0.5">
          {others.map((path) => (
            <button
              key={path}
              type="button"
              title={path}
              onClick={() => void commit(path)}
              className="max-w-full truncate rounded-md border px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {folderName(path)}
            </button>
          ))}
        </div>
      )}

      <FolderBrowser
        open={browsing}
        onOpenChange={setBrowsing}
        start={value}
        home={home}
        client={client}
        onPick={(path) => {
          setBrowsing(false);
          void commit(path);
        }}
      />
    </div>
  );
}

type Listing =
  | { status: "loading" }
  | { status: "ok"; listing: ListFolderResponse }
  | { status: "error"; message: string };

/** A click-through view of the machine's folders, starting where the field is. */
function FolderBrowser({
  open,
  onOpenChange,
  start,
  home,
  onPick,
  client,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  start: string;
  home: string | null;
  onPick: (path: string) => void;
  client: FsClient;
}) {
  const [path, setPath] = useState(start);
  const [hidden, setHidden] = useState(false);
  const [state, setState] = useState<Listing>({ status: "loading" });

  useEffect(() => {
    if (open) setPath(start);
  }, [open, start]);

  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    setState({ status: "loading" });
    client.list(path, { hidden }, abort.signal).then(
      (listing) => setState({ status: "ok", listing }),
      (error) => {
        if (abort.signal.aborted) return;
        setState({
          status: "error",
          message:
            error instanceof FsApiError
              ? error.message
              : "The backend is unreachable, so folders cannot be listed.",
        });
      },
    );
    return () => abort.abort();
  }, [open, path, hidden, client]);

  const listing = state.status === "ok" ? state.listing : null;
  const crumbs = listing ? breadcrumbs(listing.path) : [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Choose a workspace folder</DialogTitle>
          <DialogDescription>
            Agents will read and write files here. Folders on the machine running the agents.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-1 text-xs">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7 shrink-0"
            aria-label="Go to home folder"
            title="Home"
            onClick={() => setPath("~")}
          >
            <Home className="size-3.5" />
          </Button>
          <nav
            aria-label="Current folder"
            className="flex min-w-0 flex-wrap items-center font-mono text-muted-foreground"
          >
            {crumbs.map((crumb, index) => (
              <span key={crumb.path} className="flex items-center">
                {index > 0 && <ChevronRight className="size-3 shrink-0" />}
                <button
                  type="button"
                  onClick={() => setPath(crumb.path)}
                  className="rounded px-1 hover:bg-muted hover:text-foreground"
                >
                  {crumb.name}
                </button>
              </span>
            ))}
          </nav>
        </div>

        <ScrollArea className="h-72 rounded-md border">
          {state.status === "loading" && (
            <div className="flex h-72 items-center justify-center text-muted-foreground">
              <Spinner />
            </div>
          )}
          {state.status === "error" && (
            <div className="flex h-72 flex-col items-center justify-center gap-2 px-6 text-center text-xs text-destructive">
              <AlertCircle className="size-5" />
              <p>{state.message}</p>
              <Button type="button" variant="outline" size="sm" onClick={() => setPath("~")}>
                Go to home
              </Button>
            </div>
          )}
          {listing && (
            <ul className="p-1 text-sm">
              {listing.parent !== null && (
                <li>
                  <FolderRow
                    icon={<ArrowUp className="size-4" />}
                    label=".."
                    onClick={() => setPath(listing.parent as string)}
                  />
                </li>
              )}
              {listing.entries.map((entry) => (
                <li key={entry.path}>
                  <FolderRow
                    icon={<Folder className="size-4" />}
                    label={entry.name}
                    onClick={() => setPath(entry.path)}
                  />
                </li>
              ))}
              {listing.entries.length === 0 && (
                <li className="px-3 py-6 text-center text-xs text-muted-foreground">
                  No subfolders
                </li>
              )}
              {listing.truncated && (
                <li className="px-3 py-2 text-center text-[11px] text-muted-foreground">
                  Showing the first {listing.entries.length} folders
                </li>
              )}
            </ul>
          )}
        </ScrollArea>

        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="show-hidden" className="text-xs text-muted-foreground">
            Show hidden folders
          </Label>
          <Switch id="show-hidden" checked={hidden} onCheckedChange={setHidden} />
        </div>

        <DialogFooter className="items-center sm:justify-between">
          <p className="min-w-0 truncate font-mono text-[11px] text-muted-foreground">
            {listing ? displayFolder(listing.path, home ?? listing.home, 40) : ""}
          </p>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!listing}
              onClick={() => listing && onPick(listing.path)}
            >
              Use this folder
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FolderRow({
  icon,
  label,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left hover:bg-muted"
    >
      <span className="text-muted-foreground">{icon}</span>
      <span className="truncate">{label}</span>
    </button>
  );
}
