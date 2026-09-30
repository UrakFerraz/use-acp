import {
  Bot,
  Brain,
  ChevronDown,
  ChevronRight,
  CircleDollarSign,
  FileText,
  Fingerprint,
  MessageSquareText,
  PackageCheck,
  ShieldCheck,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Streamdown } from "streamdown";
import { CodeBlock } from "@/components/code-block";
import { StatChip, StatusChip } from "@/components/factory-chips";
import { FactoryEventList } from "@/components/factory-event-list";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useFactoryPrompts } from "@/hooks/use-factory-prompts";
import { parseAgentEnd, parseAgentStart } from "@/lib/factory-events";
import { fmtCost, fmtTokens, ts } from "@/lib/factory-format";
import { cn } from "@/lib/utils";
import type {
  FactoryEnvelope,
  FactoryEvent,
  FactoryGateResult,
  FactoryPhase,
} from "../../backend/src/contract.ts";

export interface FactoryPhaseDetailProps {
  adwId: string;
  phase: FactoryPhase;
  events: FactoryEvent[];
  envelopes: FactoryEnvelope[];
  gates: FactoryGateResult[];
  nowMs: number;
  onClose: () => void;
}

/**
 * One stage, opened from the waterfall: what it was asked, which agent ran it and how, the
 * prompts it was sent, every gate verdict with its evidence, what it cost, what it handed on,
 * and every event it raised.
 */
export function FactoryPhaseDetail({
  adwId,
  phase,
  events,
  envelopes,
  gates,
  nowMs,
  onClose,
}: FactoryPhaseDetailProps) {
  const agentStart = events.find((e) => e.type === "agent_start");
  const agentEnd = [...events].reverse().find((e) => e.type === "agent_end");
  const request = events.find((e) => e.type === "log" && "input" in e.payload);
  const start = ts(phase.startedAt);
  const end = phase.endedAt ? ts(phase.endedAt) : phase.status === "running" ? nowMs : start;

  return (
    <section
      className="rounded-lg border bg-card motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-1"
      aria-label={`Stage ${phase.name}`}
    >
      <header className="flex flex-wrap items-start justify-between gap-3 border-b px-4 py-3">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold">{phase.name}</h3>
            <StatusChip status={phase.status} />
            {Number.isFinite(start) && <StatChip kind="runtime" value={end - start} />}
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Badge variant="outline">{phase.kind}</Badge>
            {phase.owner && <Badge variant="outline">{phase.owner}</Badge>}
            {phase.retries > 0 && (
              <Badge variant="outline">
                attempt {phase.attempt + 1} of {phase.retries + 1}
              </Badge>
            )}
          </div>
          {phase.description && (
            <p className="text-sm text-muted-foreground">{phase.description}</p>
          )}
        </div>
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close stage detail">
          <X />
        </Button>
      </header>

      {phase.error && (
        <pre className="border-b bg-destructive/5 px-4 py-2 font-mono text-xs whitespace-pre-wrap text-destructive">
          {phase.error}
        </pre>
      )}

      <div className="grid gap-4 p-4 lg:grid-cols-[2fr_3fr]">
        <div className="min-w-0 space-y-2">
          {request && (
            <Section title="request" icon={MessageSquareText} phaseKey={phase.phaseId} defaultOpen>
              <p className="text-sm whitespace-pre-wrap">{String(request.payload.input)}</p>
            </Section>
          )}
          {agentStart && (
            <Section title="agent config" icon={Bot} phaseKey={phase.phaseId} defaultOpen>
              <AgentConfig event={agentStart} />
            </Section>
          )}
          {phase.kind === "agent" && (
            <Section title="compiled prompts" icon={FileText} phaseKey={phase.phaseId}>
              {(open) => <Prompts adwId={adwId} phaseId={phase.phaseId} enabled={open} />}
            </Section>
          )}
          {gates.length > 0 && (
            <Section
              title="gates"
              icon={ShieldCheck}
              count={gates.length}
              phaseKey={phase.phaseId}
              defaultOpen={gates.some((g) => !g.passed)}
            >
              <Gates gates={gates} />
            </Section>
          )}
          {agentEnd && (
            <Section title="cost" icon={CircleDollarSign} phaseKey={phase.phaseId}>
              <Cost event={agentEnd} />
            </Section>
          )}
          {envelopes.length > 0 && (
            <Section
              title="outputs"
              icon={PackageCheck}
              count={envelopes.length}
              phaseKey={phase.phaseId}
            >
              <Envelopes envelopes={envelopes} />
            </Section>
          )}
        </div>

        <div className="min-w-0 space-y-2">
          <h4 className="text-xs font-medium text-muted-foreground">events ({events.length})</h4>
          <FactoryEventList events={events} />
        </div>
      </div>
    </section>
  );
}

function Section({
  title,
  icon: Icon,
  count,
  phaseKey,
  defaultOpen = false,
  children,
}: {
  title: string;
  icon: typeof Bot;
  count?: number;
  /** Open state resets when the phase changes, not on every poll */
  phaseKey: string;
  defaultOpen?: boolean;
  children: ReactNode | ((open: boolean) => ReactNode);
}) {
  const [open, setOpen] = useState(defaultOpen);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset only when the phase changes
  useEffect(() => setOpen(defaultOpen), [phaseKey]);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-md border">
      <CollapsibleTrigger className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-xs font-medium hover:bg-muted/50">
        {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        <Icon className="size-3.5 text-muted-foreground" />
        {title}
        {count !== undefined && <span className="text-muted-foreground">({count})</span>}
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t px-2.5 py-2">
        {typeof children === "function" ? children(open) : children}
      </CollapsibleContent>
    </Collapsible>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function AgentConfig({ event }: { event: FactoryEvent }) {
  const config = parseAgentStart(event);
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
      <Fact label="agent">{event.name}</Fact>
      <Fact label="runs on">{config.coding_agent ?? "—"}</Fact>
      <Fact label="model">{config.model ?? "agent default"}</Fact>
      <Fact label="thinking">
        <span className="inline-flex items-center gap-1">
          <Brain className="size-3 text-muted-foreground" />
          {config.thinking ?? "—"}
        </span>
      </Fact>
      {config.purpose && <Fact label="purpose">{config.purpose}</Fact>}
      <Fact label="writes">
        {config.writes === null || config.writes === undefined
          ? "unrestricted (except protected files)"
          : config.writes.length === 0
            ? "read-only"
            : config.writes.join(", ")}
      </Fact>
      <Fact label="tools">
        {config.tools?.length ? (
          <span className="flex flex-wrap gap-1">
            {config.tools.map((tool) => (
              <Badge key={tool} variant="secondary" className="px-1.5 py-0 font-mono text-[10px]">
                {tool}
              </Badge>
            ))}
          </span>
        ) : (
          "all tools"
        )}
      </Fact>
      {config.session_id && (
        <Fact label="session">
          <span className="inline-flex items-center gap-1 font-mono text-[10px]">
            <Fingerprint className="size-3 text-muted-foreground" />
            {config.session_id}
          </span>
        </Fact>
      )}
    </dl>
  );
}

function Prompts({
  adwId,
  phaseId,
  enabled,
}: {
  adwId: string;
  phaseId: string;
  enabled: boolean;
}) {
  const state = useFactoryPrompts(adwId, phaseId, enabled);
  const [raw, setRaw] = useState(false);
  if (state.status === "error") {
    return <p className="text-xs text-destructive">Could not load the prompts.</p>;
  }
  if (state.status !== "ok") return <p className="text-xs text-muted-foreground">Loading…</p>;
  const { system, user } = state.prompts;
  if (!system && !user)
    return <p className="text-xs text-muted-foreground">No prompts recorded.</p>;
  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => setRaw(!raw)}
          className="text-xs text-muted-foreground underline"
        >
          {raw ? "rendered" : "raw"}
        </button>
      </div>
      {[
        ["system", system],
        ["user", user],
      ].map(([label, text]) =>
        text ? (
          <div key={label}>
            <div className="mb-1 text-xs font-medium text-muted-foreground">{label}</div>
            {raw ? (
              <CodeBlock>{text}</CodeBlock>
            ) : (
              <div className="max-h-80 overflow-auto rounded-md border p-2 text-xs [&_h1]:text-sm [&_h2]:text-xs [&_h3]:text-xs">
                <Streamdown>{text}</Streamdown>
              </div>
            )}
          </div>
        ) : null,
      )}
    </div>
  );
}

function Gates({ gates }: { gates: FactoryGateResult[] }) {
  return (
    <ul className="space-y-2">
      {gates.map((gate) => {
        const failed = gate.checks.filter((c) => !c.ok).length;
        return (
          <li
            key={gate.id}
            className={cn("border-l-2 pl-2", gate.passed ? "border-success" : "border-destructive")}
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-mono">{gate.gate}</span>
              <span className="text-muted-foreground">
                attempt {gate.attempt} ·{" "}
                {gate.checks.length === 0
                  ? "nothing to check"
                  : failed
                    ? `${failed} of ${gate.checks.length} failed`
                    : `${gate.checks.length} passed`}
              </span>
            </div>
            {gate.checks.length > 0 && (
              <ul className="mt-1 space-y-0.5 text-[11px]">
                {gate.checks.map((check) => (
                  <li key={check.item} className="flex gap-1.5">
                    <span className={check.ok ? "text-success" : "text-destructive"}>
                      {check.ok ? "✓" : "✗"}
                      <span className="sr-only">{check.ok ? "passed" : "failed"}</span>
                    </span>
                    <span className="min-w-0 font-mono break-all">{check.item}</span>
                    {check.note && (
                      <span className="text-muted-foreground whitespace-pre-wrap">
                        — {check.note}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Cost({ event }: { event: FactoryEvent }) {
  const { usage, cost, context_tokens, context_window } = parseAgentEnd(event);
  const rows: Array<[string, number | undefined, boolean?]> = [
    ["input", usage?.input_tokens],
    ["output", usage?.output_tokens],
    ["  thinking", usage?.reasoning_tokens, true],
    ["cache read", usage?.cache_read_tokens],
    ["cache write", usage?.cache_write_tokens],
  ];
  return (
    <div className="space-y-2 text-xs">
      <table className="w-full">
        <tbody>
          {rows.map(([label, value, nested]) => (
            <tr key={label}>
              <td className={cn("py-0.5 text-muted-foreground", nested && "pl-3")}>
                {label.trim()}
              </td>
              <td className="py-0.5 text-right font-mono tabular-nums">
                {value ? fmtTokens(value) : "—"}
              </td>
            </tr>
          ))}
          <tr className="border-t font-medium">
            <td className="py-0.5">total</td>
            <td className="py-0.5 text-right font-mono tabular-nums">
              {usage?.total_tokens ? fmtTokens(usage.total_tokens) : "—"} · {fmtCost(cost)}
            </td>
          </tr>
        </tbody>
      </table>
      {context_tokens && context_window ? (
        <div>
          <div className="mb-1 flex justify-between text-muted-foreground">
            <span>context after the last turn</span>
            <span className="font-mono tabular-nums">
              {fmtTokens(context_tokens)} / {fmtTokens(context_window)}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-muted-foreground"
              style={{
                width: `${Math.min(100, Math.max(2, (context_tokens / context_window) * 100))}%`,
              }}
            />
          </div>
        </div>
      ) : null}
      {!usage?.total_tokens && (
        <p className="text-muted-foreground">This agent reported no token usage over ACP.</p>
      )}
    </div>
  );
}

function Envelopes({ envelopes }: { envelopes: FactoryEnvelope[] }) {
  return (
    <ul className="space-y-2">
      {envelopes.map((envelope) => (
        <li key={envelope.envelopeId} className="space-y-1">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="font-mono">{envelope.outputType}</span>
            <Badge variant={envelope.valid ? "success" : "destructive"}>
              {envelope.valid ? "valid" : "invalid"}
            </Badge>
            <span className="text-muted-foreground">attempt {envelope.attempt}</span>
          </div>
          <CodeBlock tone={envelope.valid ? "default" : "removed"}>
            {envelope.valid ? JSON.stringify(envelope.payload, null, 2) : (envelope.raw ?? "")}
          </CodeBlock>
        </li>
      ))}
    </ul>
  );
}
