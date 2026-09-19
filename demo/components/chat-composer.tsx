import type { AvailableCommand, SessionModeState } from "@agentclientprotocol/sdk";
import { ArrowUp, Slash, Square } from "lucide-react";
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
}) {
  const canSend = !isPrompting && value.trim().length > 0;

  return (
    <form
      className="mx-auto w-full max-w-3xl"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSend) onSend();
      }}
    >
      <InputGroup>
        <InputGroupTextarea
          id="promptText"
          aria-label="Message to agent"
          value={value}
          onChange={(e) => onChange(e.target.value)}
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
