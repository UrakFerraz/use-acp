import { MoreHorizontal, RefreshCw, Trash2, X } from "lucide-react";
import { useState } from "react";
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
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  effortLabel,
  effortRank,
  harnessStyle,
  TIME_RANGES,
  type TimeRange,
  vendorStyle,
} from "@/lib/observability-dimensions";

export interface DashboardFilters {
  range: TimeRange;
  harness?: string;
  agentId?: string;
  vendor?: string;
  model?: string;
  effort?: string;
}

export const NO_FILTERS: DashboardFilters = { range: "all" };

export interface FilterOptions {
  agents: Array<{ id: string; name: string }>;
  harnesses: string[];
  vendors: string[];
  models: string[];
  efforts: string[];
}

type DimensionKey = Exclude<keyof DashboardFilters, "range">;

const ALL = "__all__";

function FilterSelect({
  label,
  plural,
  value,
  options,
  onChange,
}: {
  label: string;
  plural: string;
  value: string | undefined;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string | undefined) => void;
}) {
  if (options.length === 0) return null;
  return (
    <Select value={value ?? ALL} onValueChange={(v) => onChange(v === ALL ? undefined : v)}>
      <SelectTrigger className="h-8 w-auto min-w-28 gap-1.5 text-xs" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>All {plural}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * One row of filters above everything they affect: time range, then the dimensions from widest to
 * narrowest. Dimension filters beyond agent need the database, so offline they are not offered.
 * Rarely used actions (refresh, resetting this tab's telemetry) sit in an overflow menu.
 */
export function FilterBar({
  filters,
  options,
  online,
  onChange,
  onRefresh,
  onResetTelemetry,
  inspectedSessionId,
  sessionCount,
}: {
  filters: DashboardFilters;
  options: FilterOptions;
  online: boolean;
  onChange: (filters: DashboardFilters) => void;
  onRefresh: () => void;
  onResetTelemetry: (sessionId?: string) => void;
  inspectedSessionId: string | null;
  sessionCount: number;
}) {
  const [confirmReset, setConfirmReset] = useState(false);
  const set = (key: DimensionKey) => (value: string | undefined) =>
    onChange({ ...filters, [key]: value });
  const active =
    filters.range !== "all" || Object.entries(filters).some(([k, v]) => k !== "range" && v);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        value={filters.range}
        onValueChange={(v) => onChange({ ...filters, range: v as TimeRange })}
      >
        <SelectTrigger
          className="h-8 w-auto min-w-28 text-xs"
          aria-label="Time range"
          disabled={!online}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {TIME_RANGES.map((range) => (
            <SelectItem key={range.value} value={range.value}>
              {range.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {online && (
        <FilterSelect
          label="Harness"
          plural="harnesses"
          value={filters.harness}
          onChange={set("harness")}
          options={options.harnesses.map((h) => ({ value: h, label: harnessStyle(h).label }))}
        />
      )}
      <FilterSelect
        label="Agent"
        plural="agents"
        value={filters.agentId}
        onChange={set("agentId")}
        options={options.agents.map((a) => ({ value: a.id, label: a.name }))}
      />
      {online && (
        <>
          <FilterSelect
            label="Vendor"
            plural="vendors"
            value={filters.vendor}
            onChange={set("vendor")}
            options={options.vendors.map((v) => ({ value: v, label: vendorStyle(v).label }))}
          />
          <FilterSelect
            label="Model"
            plural="models"
            value={filters.model}
            onChange={set("model")}
            options={options.models.map((m) => ({ value: m, label: m }))}
          />
          <FilterSelect
            label="Effort"
            plural="efforts"
            value={filters.effort}
            onChange={set("effort")}
            options={[...options.efforts]
              .sort((a, b) => effortRank(a) - effortRank(b))
              .map((e) => ({ value: e, label: effortLabel(e) ?? e }))}
          />
        </>
      )}
      {active && (
        <Button
          variant="ghost"
          size="sm"
          className="h-8 gap-1 text-xs text-muted-foreground"
          onClick={() => onChange(NO_FILTERS)}
        >
          <X className="size-3.5" />
          Clear
        </Button>
      )}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="ml-auto size-8" aria-label="More actions">
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={onRefresh}>
            <RefreshCw className="size-3.5" />
            Refresh
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setConfirmReset(true)}>
            <Trash2 className="size-3.5" />
            Reset tab telemetry…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={confirmReset} onOpenChange={setConfirmReset}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset this tab's telemetry?</AlertDialogTitle>
            <AlertDialogDescription>
              This clears the token counts, costs and timings this tab holds in memory. What is
              already saved to the database is kept, and shows again on the next refresh. The
              conversations themselves are left alone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            {inspectedSessionId && (
              <AlertDialogAction onClick={() => onResetTelemetry(inspectedSessionId)}>
                This session
              </AlertDialogAction>
            )}
            <AlertDialogAction onClick={() => onResetTelemetry()}>
              All {sessionCount} sessions
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
