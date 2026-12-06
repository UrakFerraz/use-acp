import type { AvailableCommand, SessionModeState } from "@agentclientprotocol/sdk";
import { ArrowUp, ImagePlus, Slash, Square, X } from "lucide-react";
import { useRef, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@/components/ui/input-group";
import { Kbd } from "@/components/ui/kbd";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { ACCEPTED_IMAGE_TYPES, type PromptImage } from "@/lib/prompt-images";

/** The image files among what was pasted or dropped. */
function imageFilesOf(list: FileList | null | undefined): File[] {
  return [...(list ?? [])].filter((file) => file.type.startsWith("image/"));
}

export function ChatComposer({
  value,
  onChange,
  onSend,
  onCancel,
  isPrompting,
  isCancelling,
  availableCommands,
  onInsertCommand,
  sessionMode,
  onSetMode,
  isSettingMode,
  acceptsImages = false,
  images = [],
  onAddImages,
  onRemoveImage,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onCancel: () => void;
  isPrompting: boolean;
  isCancelling: boolean;
  availableCommands: AvailableCommand[];
  onInsertCommand: (name: string) => void;
  sessionMode: SessionModeState | null | undefined;
  onSetMode: (modeId: string) => void;
  isSettingMode: boolean;
  /** The agent takes images (promptCapabilities.image): paste, drop and pick are on */
  acceptsImages?: boolean;
  images?: PromptImage[];
  onAddImages?: (files: File[]) => void;
  onRemoveImage?: (id: string) => void;
}) {
  const shownImages = acceptsImages ? images : [];
  const canSend = !isPrompting && (value.trim().length > 0 || shownImages.length > 0);
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const takesFiles = acceptsImages && !isPrompting && onAddImages !== undefined;

  return (
    <form
      className="mx-auto w-full max-w-3xl"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSend) onSend();
      }}
      onDragOver={(e) => {
        if (!takesFiles || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        setDragging(false);
        if (!takesFiles) return;
        const files = imageFilesOf(e.dataTransfer.files);
        if (files.length === 0) return;
        e.preventDefault();
        onAddImages?.(files);
      }}
    >
      {/* Outside the InputGroup: its addons focus the group's first <input> on click */}
      {acceptsImages && onAddImages && (
        <input
          ref={fileInput}
          type="file"
          accept={ACCEPTED_IMAGE_TYPES.join(",")}
          multiple
          hidden
          onChange={(e) => {
            const files = imageFilesOf(e.target.files);
            e.target.value = "";
            if (files.length > 0) onAddImages(files);
          }}
        />
      )}
      <InputGroup className={dragging ? "ring-2 ring-ring" : undefined}>
        {shownImages.length > 0 && (
          <InputGroupAddon align="block-start" className="flex-wrap gap-2">
            {shownImages.map((image) => (
              <div key={image.id} className="group relative">
                <img
                  src={image.previewUrl}
                  alt={image.name}
                  title={image.name}
                  className="size-14 rounded-md border object-cover"
                />
                <button
                  type="button"
                  onClick={() => onRemoveImage?.(image.id)}
                  disabled={isPrompting}
                  aria-label={`Remove ${image.name}`}
                  className="absolute -top-1.5 -right-1.5 rounded-full border bg-background p-0.5 text-muted-foreground shadow-sm hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              </div>
            ))}
          </InputGroupAddon>
        )}
        <InputGroupTextarea
          id="promptText"
          aria-label="Message to agent"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onPaste={(e) => {
            if (!takesFiles) return;
            const files = imageFilesOf(e.clipboardData.files);
            if (files.length === 0) return;
            // A pasted screenshot is the image itself, not its file name as text
            e.preventDefault();
            onAddImages?.(files);
          }}
          onKeyDown={(e) => {
            // Enter sends, Shift+Enter adds a new line; ignore Enter while an IME is composing
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (canSend) onSend();
            }
          }}
          placeholder="Message the agent…"
          disabled={isPrompting}
          className="max-h-48 min-h-16"
        />
        <InputGroupAddon align="block-end" className="flex-wrap gap-1">
          {acceptsImages && onAddImages && (
            <InputGroupButton
              variant="outline"
              size="icon-xs"
              aria-label="Attach images"
              title="Attach images (or paste / drop them)"
              disabled={isPrompting}
              onClick={() => fileInput.current?.click()}
            >
              <ImagePlus />
            </InputGroupButton>
          )}
          {availableCommands.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <InputGroupButton
                  variant="outline"
                  size="icon-xs"
                  aria-label="Insert slash command"
                >
                  <Slash />
                </InputGroupButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="max-h-72 max-w-80">
                <DropdownMenuLabel>Slash commands</DropdownMenuLabel>
                {availableCommands.map((command) => (
                  <DropdownMenuItem
                    key={command.name}
                    onSelect={() => onInsertCommand(command.name)}
                    className="flex-col items-start gap-0.5"
                  >
                    <span className="font-medium">/{command.name}</span>
                    {command.description && (
                      <span className="text-xs text-muted-foreground">{command.description}</span>
                    )}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {sessionMode && sessionMode.availableModes.length > 1 && (
            <Select
              value={sessionMode.currentModeId}
              onValueChange={onSetMode}
              disabled={isSettingMode}
            >
              <SelectTrigger size="sm" className="h-6 gap-1 px-2 text-xs" aria-label="Session mode">
                {isSettingMode && <Spinner className="size-3" />}
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sessionMode.availableModes.map((mode) => (
                  <SelectItem key={mode.id} value={mode.id} title={mode.description ?? undefined}>
                    {mode.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          <span className="ml-auto hidden items-center gap-1 text-xs text-muted-foreground sm:flex">
            <Kbd>Enter</Kbd> send · <Kbd>Shift</Kbd>+<Kbd>Enter</Kbd> new line
          </span>

          {isPrompting ? (
            <InputGroupButton
              variant="destructive"
              size="icon-xs"
              className="ml-auto rounded-full sm:ml-0"
              onClick={onCancel}
              disabled={isCancelling}
              aria-label="Cancel"
            >
              {isCancelling ? <Spinner /> : <Square className="fill-current" />}
            </InputGroupButton>
          ) : (
            <InputGroupButton
              type="submit"
              variant="default"
              size="icon-xs"
              className="ml-auto rounded-full sm:ml-0"
              disabled={!canSend}
              aria-label="Send"
            >
              <ArrowUp />
            </InputGroupButton>
          )}
        </InputGroupAddon>
      </InputGroup>
    </form>
  );
}
