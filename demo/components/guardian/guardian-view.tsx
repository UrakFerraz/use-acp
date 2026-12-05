import {
  ArrowLeft,
  CircleStop,
  Cpu,
  OctagonX,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Skull,
  WifiOff,
  type Zap,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Guardian } from "@/hooks/use-guardian";
import { useNow } from "@/hooks/use-now";
import {
  formatBytes,
  formatCpu,
  formatDuration,
  groupByOwner,
  guardedConnections,
  hubName,
  lastScan,
  ORIGIN_NAMES,
  type OwnerGroup,
  type ProcessRow,
  processRows,
  REASON_TEXT,
  recentEvents,
} from "@/lib/guardian/view-model";
import { cn } from "@/lib/utils";
import type { GuardianEvent } from "../../../backend/src/guardian/contract.ts";
import { GuardianSettingsCard } from "./guardian-settings";

/**
 * The Process Guardian page: what the processes Software Factory and Agents Teams start are
 * doing, which look stuck, and the way to end one or stop its agent's turn. See
 * demo/PROCESS-GUARDIAN-PLAN.md.
 */
export function GuardianView({
  guardian,
  onBackToChat,
}: {
  guardian: Guardian;
  onBackToChat: () => void;
}) {
  const { overview, status } = guardian;
  const now = useNow(true, 5000);
  const [scanning, setScanning] = useState(false);
  const rows = processRows(overview);
  const groups = groupByOwner(rows);
  const connections = guardedConnections(overview);
  const events = recentEvents(overview);
  const scannedAt = lastScan(overview);
  const hubs = overview?.hubs ?? [];
  const online = hubs.filter((hub) => hub.online);

  const scan = async () => {
    setScanning(true);
    try {
      await guardian.scan();
    } catch (error) {
      toast.error(`Scan failed: ${(error as Error).message}`);
    } finally {
      setScanning(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b px-4 py-2.5">
        <Button variant="ghost" size="sm" onClick={onBackToChat}>
          <ArrowLeft />
          Chat
        </Button>
        {guardian.flaggedCount > 0 ? (
          <ShieldAlert className="size-4 text-destructive" aria-hidden />
        ) : (
          <ShieldCheck className="size-4 text-muted-foreground" aria-hidden />
        )}
        <h2 className="text-sm font-semibold">Process Guardian</h2>
        <span className="hidden text-xs text-muted-foreground md:inline">
          Watches the processes Software Factory and Agents Teams start
        </span>
        <div className="ml-auto flex items-center gap-2">
          {status === "offline" ? (
            <Badge variant="outline" className="gap-1.5 text-muted-foreground">
              <WifiOff className="size-3" />
              Backend unreachable
            </Badge>
          ) : (
            scannedAt !== null && (
              <span className="hidden text-xs text-muted-foreground sm:inline">
                Scanned {formatDuration(now - scannedAt)} ago
              </span>
            )
          )}
          <Button variant="outline" size="sm" onClick={scan} disabled={scanning || status !== "ok"}>
            <RefreshCw className={cn(scanning && "animate-spin")} />
            Scan now
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {status === "loading" ? (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
            <Spinner />
            Asking the hubs
          </div>
        ) : !overview ? (
          <Empty className="h-full">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <WifiOff />
              </EmptyMedia>
              <EmptyTitle>The backend isn't answering</EmptyTitle>
              <EmptyDescription>
                The guardian's view comes through the backend: start it with{" "}
                <code>pnpm backend:dev</code>.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="mx-auto max-w-6xl space-y-6 p-4 md:p-6">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat
                label="Flagged"
                value={guardian.flaggedCount}
                alert={guardian.flaggedCount > 0}
              />
              <Stat label="Watched processes" value={rows.length} />
              <Stat label="Guarded connections" value={connections.length} />
              <Stat
                label="Hubs online"
                value={`${online.length} / ${hubs.length}`}
                alert={online.length < hubs.length}
              />
            </div>

            <HubStrip hubs={hubs} />

            <section className="space-y-3">
              <h3 className="text-sm font-semibold">Processes</h3>
              {groups.length === 0 ? (
                <Empty className="border border-dashed py-10">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <ShieldCheck />
                    </EmptyMedia>
                    <EmptyTitle>
                      {!overview.settings.enabled
                        ? "The guardian is off"
                        : connections.length === 0
                          ? "Nothing to watch"
                          : "Nothing running under the guarded agents"}
                    </EmptyTitle>
                    <EmptyDescription>
                      {!overview.settings.enabled
                        ? "Turn on Watch processes in the settings below."
                        : connections.length === 0
                          ? "No Software Factory or Agents Teams run is active right now."
                          : `${connections.length} guarded connection${connections.length === 1 ? " is" : "s are"} open; their tool calls show up here once a scan sees them.`}
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                groups.map((group) => (
                  <OwnerCard key={group.id} group={group} guardian={guardian} />
                ))
              )}
            </section>

            {/* minmax(0, …): a long command truncates instead of widening the page */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
              <Activity events={events} now={now} />
              <GuardianSettingsCard
                settings={overview.settings}
                saved={overview.saved}
                onSave={guardian.updateSettings}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  alert = false,
}: {
  label: string;
  value: number | string;
  alert?: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-lg border px-4 py-3",
        alert && "border-destructive/40 bg-destructive/5",
      )}
    >
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn("text-2xl font-semibold tabular-nums", alert && "text-destructive")}>
        {value}
      </div>
    </div>
  );
}

function HubStrip({ hubs }: { hubs: NonNullable<Guardian["overview"]>["hubs"] }) {
  if (hubs.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        No hubs to ask: set GUARDIAN_HUB_PORTS for the backend.
      </p>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      {hubs.map((hub) => {
        const problem = !hub.online
          ? hub.error
          : !hub.report.supported
            ? "Can't watch processes here: Linux only"
            : null;
        return (
          <Tooltip key={hub.port}>
            <TooltipTrigger asChild>
              <Badge variant="outline" className="gap-1.5 font-normal">
                <span
                  className={cn(
                    "size-1.5 rounded-full",
                    problem ? "bg-muted-foreground/50" : "bg-emerald-500",
                  )}
                />
                {hubName(hub.port)}
                {/* A hub with no agent in agents.ts is already named by its port */}
                {!hubName(hub.port).endsWith(`:${hub.port}`) && (
                  <span className="text-muted-foreground">:{hub.port}</span>
                )}
              </Badge>
            </TooltipTrigger>
            <TooltipContent>
              {problem ??
                `${hub.online ? hub.report.guarded.length : 0} guarded connection(s), scanning every ${
                  hub.online ? formatDuration(hub.report.intervalMs) : "—"
                }`}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}

function OwnerCard({ group, guardian }: { group: OwnerGroup; guardian: Guardian }) {
  const [interrupting, setInterrupting] = useState(false);
  const flagged = group.rows.filter((row) => row.process.reasons.length > 0).length;
  const turnActive = group.connection?.turnActive === true;

  const interrupt = async () => {
    if (!group.connection) return;
    setInterrupting(true);
    try {
      await guardian.interrupt(group.port, group.connection.connection);
      toast.success(`Asked ${group.label} to stop its turn`, {
        description: "The agent stays up, with its context.",
      });
    } catch (error) {
      toast.error(`Could not interrupt ${group.label}: ${(error as Error).message}`);
    } finally {
      setInterrupting(false);
    }
  };

  return (
    <Card className={cn("gap-3 py-4", flagged > 0 && "border-destructive/40")}>
      <CardHeader className="px-4">
        <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant="secondary">{ORIGIN_NAMES[group.origin]}</Badge>
          {group.label}
          {flagged > 0 && <Badge variant="destructive">{flagged} flagged</Badge>}
        </CardTitle>
        <CardDescription className="text-xs">
          on {group.hub}
          {group.connection
            ? turnActive
              ? " · turn running"
              : " · idle"
            : " · its connection has closed"}
        </CardDescription>
        {group.connection && (
          <CardAction>
            <Tooltip>
              <TooltipTrigger asChild>
                <span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!turnActive || interrupting}
                    onClick={interrupt}
                  >
                    <CircleStop />
                    Interrupt agent
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>
                {turnActive
                  ? "Stops this agent's turn (like Ctrl+C). The agent stays up; nothing is relaunched."
                  : "No turn is running"}
              </TooltipContent>
            </Tooltip>
          </CardAction>
        )}
      </CardHeader>
      {/* The table fits the card: the command takes what's left and truncates, and a narrow
          card drops PID, CPU and age (by the card's width, not the window's) */}
      <CardContent className="@container px-4">
        <table className="w-full table-fixed text-xs">
          <thead className="text-left text-muted-foreground">
            <tr className="border-b">
              <th className="py-1.5 pr-3 font-medium">Command</th>
              <th className={cn(COLUMN.pid, "py-1.5 pr-3 text-right font-medium")}>PID</th>
              <th className={cn(COLUMN.memory, "py-1.5 pr-3 text-right font-medium")}>Memory</th>
              <th className={cn(COLUMN.cpu, "py-1.5 pr-3 text-right font-medium")}>CPU</th>
              <th className={cn(COLUMN.age, "py-1.5 pr-3 text-right font-medium")}>Age</th>
              <th className={cn(COLUMN.flags, "py-1.5 pr-3 font-medium")}>Flags</th>
              <th className={cn(COLUMN.end, "py-1.5")} />
            </tr>
          </thead>
          <tbody>
            {group.rows.map((row) => (
              <ProcessLine key={row.id} row={row} guardian={guardian} />
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

/** Widths of the process table's columns, and the card widths that show the optional ones */
const NUMBER = "py-1.5 pr-3 text-right whitespace-nowrap tabular-nums";
const COLUMN = {
  pid: "hidden w-16 @xl:table-cell",
  memory: "w-20",
  cpu: "hidden w-16 @lg:table-cell",
  age: "hidden w-16 @md:table-cell",
  flags: "w-28",
  end: "w-20",
};

function ProcessLine({ row, guardian }: { row: ProcessRow; guardian: Guardian }) {
  const { process } = row;
  const flagged = process.reasons.length > 0;
  return (
    <tr className={cn("border-b last:border-0", flagged && "bg-destructive/5")}>
      <td className="py-1.5 pr-3">
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="block truncate font-mono">{process.command}</span>
          </TooltipTrigger>
          <TooltipContent className="max-w-xl font-mono break-all">
            {process.command}
          </TooltipContent>
        </Tooltip>
      </td>
      <td className={cn(COLUMN.pid, NUMBER, "text-muted-foreground")}>{process.pid}</td>
      <td className={cn(COLUMN.memory, NUMBER)}>{formatBytes(process.memoryBytes)}</td>
      <td className={cn(COLUMN.cpu, NUMBER)}>{formatCpu(process.cpuPercent)}</td>
      <td className={cn(COLUMN.age, NUMBER)}>{formatDuration(process.ageMs)}</td>
      <td className="py-1.5 pr-3">
        <div className="flex flex-wrap gap-1">
          {process.reasons.map((reason) => (
            <Tooltip key={reason}>
              <TooltipTrigger asChild>
                <Badge variant={reason === "group" ? "outline" : "destructive"}>
                  {REASON_TEXT[reason].label}
                </Badge>
              </TooltipTrigger>
              <TooltipContent>{REASON_TEXT[reason].description}</TooltipContent>
            </Tooltip>
          ))}
          {process.ending && (
            <Badge variant="outline" className="text-muted-foreground">
              Ending…
            </Badge>
          )}
        </div>
      </td>
      <td className="py-1.5 text-right">
        <KillButton row={row} guardian={guardian} />
      </td>
    </tr>
  );
}

function KillButton({ row, guardian }: { row: ProcessRow; guardian: Guardian }) {
  const { process } = row;
  const [busy, setBusy] = useState(false);
  const kill = async () => {
    setBusy(true);
    try {
      const pids = await guardian.kill(row.port, process.pid, process.startTicks);
      const more = pids.length > 1 ? ` and ${pids.length - 1} under it` : "";
      toast.success(`Ending ${process.comm} (pid ${process.pid})${more}`);
    } catch (error) {
      toast.error(`Could not end pid ${process.pid}: ${(error as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          variant={process.reasons.length > 0 ? "destructive" : "ghost"}
          size="sm"
          className="h-7"
          disabled={busy || process.ending}
        >
          <OctagonX />
          End
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            End {process.comm} (pid {process.pid})?
          </AlertDialogTitle>
          <AlertDialogDescription>
            It and every process it started get SIGTERM now, and SIGKILL 5 seconds later if they're
            still there. The tool call that started it fails; {process.owner.label} keeps going.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <pre className="max-h-32 overflow-auto rounded-md bg-muted p-2 text-xs whitespace-pre-wrap break-all">
          {process.command}
        </pre>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={kill}
            className="bg-destructive text-white hover:bg-destructive/90"
          >
            End process
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const EVENT_TEXT: Record<GuardianEvent["kind"], { label: string; icon: typeof Zap }> = {
  flagged: { label: "Flagged", icon: ShieldAlert },
  killed: { label: "Ended", icon: OctagonX },
  "auto-killed": { label: "Ended automatically", icon: Skull },
  interrupted: { label: "Interrupted", icon: CircleStop },
};

function Activity({ events, now }: { events: ReturnType<typeof recentEvents>; now: number }) {
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle className="text-sm">Activity</CardTitle>
        <CardDescription className="text-xs">
          What the guardian flagged, and what was ended or interrupted. Kept by each hub until it
          restarts.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {events.length === 0 ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Cpu className="size-3.5" />
            Nothing yet.
          </p>
        ) : (
          <ul className="space-y-2">
            {events.map((event) => {
              const { label, icon: Icon } = EVENT_TEXT[event.kind];
              return (
                <li key={event.id} className="flex items-start gap-2 text-xs">
                  <Icon
                    className={cn(
                      "mt-0.5 size-3.5 shrink-0",
                      event.kind === "flagged" ? "text-destructive" : "text-muted-foreground",
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-1.5">
                      <span className="font-medium">{label}</span>
                      {event.command ? (
                        <span
                          className="max-w-full min-w-0 truncate font-mono"
                          title={event.command}
                        >
                          {event.command}
                        </span>
                      ) : (
                        <span>the turn</span>
                      )}
                    </div>
                    <div className="text-muted-foreground">
                      {ORIGIN_NAMES[event.owner.origin]} · {event.owner.label} · {event.hub}
                      {event.reasons.length > 0 &&
                        ` · ${event.reasons.map((r) => REASON_TEXT[r].label.toLowerCase()).join(", ")}`}
                    </div>
                  </div>
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {formatDuration(Math.max(0, now - event.at))} ago
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
