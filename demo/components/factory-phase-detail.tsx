import { useState } from "react";
import { CodeBlock } from "@/components/code-block";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type {
  FactoryEnvelope,
  FactoryEvent,
  FactoryGateResult,
  FactoryPhase,
} from "../../backend/src/contract.ts";

type Tab = "envelope" | "gates" | "events" | "prompts";
const TABS: { id: Tab; label: string }[] = [
  { id: "envelope", label: "Envelope" },
  { id: "gates", label: "Gates" },
  { id: "events", label: "Events" },
  { id: "prompts", label: "Prompts" },
];

// No shadcn `tabs` primitive is installed in this project and the sandbox has no network access
// to add one, so this hand-rolls the minimal tab-like UI (a row of toggle buttons plus
// conditional rendering) out of existing primitives instead.
function TabBar({ active, onChange }: { active: Tab; onChange: (tab: Tab) => void }) {
  return (
    <div className="flex gap-1 border-b" role="tablist">
      {TABS.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={active === tab.id}
          onClick={() => onChange(tab.id)}
          className={cn(
            "border-b-2 px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors",
            active === tab.id
              ? "border-primary text-foreground"
              : "border-transparent hover:text-foreground",
          )}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

function EnvelopeTab({ envelope }: { envelope: FactoryEnvelope | undefined }) {
  if (!envelope) {
    return <p className="p-3 text-sm text-muted-foreground">No envelope for this phase yet.</p>;
  }
  return (
    <div className="space-y-2 p-3">
      <div className="flex items-center gap-2 text-xs">
        <Badge variant={envelope.valid ? "success" : "destructive"}>
          {envelope.valid ? "valid" : "invalid"}
        </Badge>
        <span className="text-muted-foreground">
          {envelope.role} · attempt {envelope.attempt}
        </span>
      </div>
      {envelope.errors && envelope.errors.length > 0 && (
        <CodeBlock tone="removed" title="Errors">
          {JSON.stringify(envelope.errors, null, 2)}
        </CodeBlock>
      )}
      <CodeBlock title="Fields">{JSON.stringify(envelope.data, null, 2)}</CodeBlock>
      {envelope.raw && <CodeBlock title="Raw">{envelope.raw}</CodeBlock>}
    </div>
  );
}

function GatesTab({ gates }: { gates: FactoryGateResult[] }) {
  if (gates.length === 0) {
    return <p className="p-3 text-sm text-muted-foreground">No gate results for this phase yet.</p>;
  }
  return (
    <div className="space-y-3 p-3">
      {gates.map((gate) => (
        <div key={gate.id} className="space-y-1">
          <div className="flex items-center gap-2 text-xs">
            <Badge variant={gate.passed ? "success" : "destructive"}>
              {gate.passed ? "passed" : "failed"}
            </Badge>
            <span className="text-muted-foreground">attempt {gate.attempt}</span>
          </div>
          <ul className="space-y-0.5 pl-1">
            {gate.checks.map((check) => (
              <li key={check.name} className="flex items-start gap-1.5 text-xs">
                <span className={check.passed ? "text-success" : "text-destructive"}>
                  {check.passed ? "✓" : "✗"}
                </span>
                <span>
                  {check.name}
                  {check.message && (
                    <span className="text-muted-foreground"> — {check.message}</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function EventsTab({ events }: { events: FactoryEvent[] }) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");

  const toggle = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const filtered = filter
    ? events.filter((e) => e.type.includes(filter) || e.message?.includes(filter))
    : events;

  if (events.length === 0) {
    return <p className="p-3 text-sm text-muted-foreground">No events for this phase yet.</p>;
  }

  return (
    <div className="space-y-2 p-3">
      <input
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder="Filter events…"
        className="w-full rounded-md border bg-background px-2 py-1 text-xs"
      />
      <ul className="space-y-1">
        {filtered.map((event) => {
          const isToolCall = event.type === "tool_call";
          const isOpen = expanded.has(event.id);
          return (
            <li key={event.id} className="rounded-md border p-1.5 text-xs">
              <button
                type="button"
                onClick={() => isToolCall && toggle(event.id)}
                className={cn(
                  "flex w-full items-center justify-between gap-2 text-left",
                  isToolCall && "cursor-pointer",
                )}
              >
                <span className="flex items-center gap-1.5">
                  <Badge variant="outline">{event.type}</Badge>
                  {event.role && <span className="text-muted-foreground">{event.role}</span>}
                  <span>{event.message}</span>
                </span>
                <span className="shrink-0 text-muted-foreground">
                  {new Date(event.occurredAt).toLocaleTimeString()}
                </span>
              </button>
              {isToolCall && isOpen && (
                <CodeBlock className="mt-1.5">{JSON.stringify(event.payload, null, 2)}</CodeBlock>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** agent_start's payload is where the run recorded exactly what it sent the role, so the prompt
 * tab reads straight off that event rather than a dedicated table. */
function PromptsTab({ events }: { events: FactoryEvent[] }) {
  const starts = events.filter((e) => e.type === "agent_start");
  if (starts.length === 0) {
    return (
      <p className="p-3 text-sm text-muted-foreground">No prompts recorded for this phase yet.</p>
    );
  }
  return (
    <div className="space-y-3 p-3">
      {starts.map((event) => {
        const payload = event.payload as { system?: string; user?: string; prompt?: string };
        return (
          <div key={event.id} className="space-y-2">
            {payload.system && <CodeBlock title="System">{payload.system}</CodeBlock>}
            {(payload.user ?? payload.prompt) && (
              <CodeBlock title="User">{payload.user ?? payload.prompt}</CodeBlock>
            )}
            {!payload.system && !payload.user && !payload.prompt && (
              <CodeBlock title="Payload">{JSON.stringify(payload, null, 2)}</CodeBlock>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function FactoryPhaseDetail({
  phase,
  envelope,
  gates,
  events,
}: {
  phase: FactoryPhase | null;
  envelope: FactoryEnvelope | undefined;
  gates: FactoryGateResult[];
  events: FactoryEvent[];
}) {
  const [tab, setTab] = useState<Tab>("envelope");

  if (!phase) {
    return (
      <p className="p-4 text-center text-sm text-muted-foreground">
        Select a phase on the swimlane to see its detail.
      </p>
    );
  }

  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex items-center justify-between px-3 pt-2">
        <h3 className="text-sm font-medium">{phase.name}</h3>
        {phase.reason && <p className="truncate text-xs text-muted-foreground">{phase.reason}</p>}
      </div>
      <TabBar active={tab} onChange={setTab} />
      <div className="min-h-0 flex-1 overflow-auto">
        {tab === "envelope" && <EnvelopeTab envelope={envelope} />}
        {tab === "gates" && <GatesTab gates={gates} />}
        {tab === "events" && <EventsTab events={events} />}
        {tab === "prompts" && <PromptsTab events={events} />}
      </div>
    </div>
  );
}
