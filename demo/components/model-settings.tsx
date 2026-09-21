import type {
  SessionConfigOption,
  SessionConfigSelectGroup,
  SessionConfigSelectOption,
} from "@agentclientprotocol/sdk";
import { Brain, Cpu, Zap } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";

type SelectConfigOption = Extract<SessionConfigOption, { type: "select" }>;
type BooleanConfigOption = Extract<SessionConfigOption, { type: "boolean" }>;
export type ConfigValue = string | boolean;

function isGrouped(
  options: SelectConfigOption["options"],
): options is Array<SessionConfigSelectGroup> {
  return options.length > 0 && "group" in (options[0] as object);
}

function flatOptions(option: SelectConfigOption): SessionConfigSelectOption[] {
  return isGrouped(option.options) ? option.options.flatMap((g) => g.options) : option.options;
}

// Categories are a UX hint only, so fall back to the id/name for agents that omit them
function findSelect(
  options: SessionConfigOption[],
  category: string,
  fallback: RegExp,
): SelectConfigOption | undefined {
  const selects = options.filter((o): o is SelectConfigOption => o.type === "select");
  return (
    selects.find((o) => o.category === category) ??
    selects.find((o) => !o.category && (fallback.test(o.id) || fallback.test(o.name)))
  );
}

function findFastMode(options: SessionConfigOption[]): BooleanConfigOption | undefined {
  return options.find(
    (o): o is BooleanConfigOption =>
      o.type === "boolean" && (/fast/i.test(o.id) || /fast/i.test(o.name)),
  );
}

/** Model, effort and fast mode controls built from the agent's session config options. */
export function ModelSettings({
  configOptions,
  onChange,
  disabled,
}: {
  configOptions: SessionConfigOption[];
  onChange: (configId: string, value: ConfigValue) => void;
  disabled: boolean;
}) {
  const model = findSelect(configOptions, "model", /^model$/i);
  const effort = findSelect(configOptions, "thought_level", /effort|thought|reasoning/i);
  const fastMode = findFastMode(configOptions);

  if (!model && !effort && !fastMode) {
    return (
      <p className="text-xs text-muted-foreground">This agent doesn't offer model settings.</p>
    );
  }

  return (
    <div className="space-y-4">
      {model && <ModelSelect option={model} onChange={onChange} disabled={disabled} />}
      {effort && <EffortSlider option={effort} onChange={onChange} disabled={disabled} />}
      {fastMode && <FastModeSwitch option={fastMode} onChange={onChange} disabled={disabled} />}
    </div>
  );
}

function ModelSelect({
  option,
  onChange,
  disabled,
}: {
  option: SelectConfigOption;
  onChange: (configId: string, value: ConfigValue) => void;
  disabled: boolean;
}) {
  const id = useId();
  // An allowlist can leave nothing when the agent lacks those providers
  if (option.options.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">None of the allowed models are available.</p>
    );
  }
  const renderItem = (item: SessionConfigSelectOption) => (
    <SelectItem key={item.value} value={item.value} title={item.description ?? undefined}>
      {item.name}
    </SelectItem>
  );

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="flex items-center gap-1.5 text-xs">
        <Cpu className="size-3.5 text-muted-foreground" aria-hidden="true" />
        {option.name}
      </Label>
      <Select
        value={option.currentValue}
        onValueChange={(value) => onChange(option.id, value)}
        disabled={disabled}
      >
        <SelectTrigger id={id} className="w-full bg-background">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {isGrouped(option.options)
            ? option.options.map((group) => (
                <SelectGroup key={group.group}>
                  <SelectLabel>{group.name}</SelectLabel>
                  {group.options.map(renderItem)}
                </SelectGroup>
              ))
            : option.options.map(renderItem)}
        </SelectContent>
      </Select>
    </div>
  );
}

function EffortSlider({
  option,
  onChange,
  disabled,
}: {
  option: SelectConfigOption;
  onChange: (configId: string, value: ConfigValue) => void;
  disabled: boolean;
}) {
  // A "default" level reads best at the start of the scale; some agents send it last
  const levels = [...flatOptions(option)].sort(
    (a, b) => Number(b.value === "default") - Number(a.value === "default"),
  );
  const currentIndex = Math.max(
    0,
    levels.findIndex((level) => level.value === option.currentValue),
  );
  // Local position while dragging; the agent is only asked once the thumb is released
  const [index, setIndex] = useState(currentIndex);
  useEffect(() => setIndex(currentIndex), [currentIndex]);

  if (levels.length < 2) return null;
  const current = levels[index];

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="flex items-center gap-1.5 font-medium">
          <Brain className="size-3.5 text-muted-foreground" aria-hidden="true" />
          {option.name}
        </span>
        <span className="truncate text-muted-foreground" title={current?.description ?? undefined}>
          {current?.name}
        </span>
      </div>
      <Slider
        min={0}
        max={levels.length - 1}
        step={1}
        value={[index]}
        disabled={disabled}
        aria-label={option.name}
        onValueChange={([value]) => setIndex(value ?? currentIndex)}
        onValueCommit={([value]) => {
          const level = value === undefined ? undefined : levels[value];
          if (level && level.value !== option.currentValue) onChange(option.id, level.value);
        }}
      />
      <div className="flex justify-between gap-1 text-[10px] text-muted-foreground/70">
        {levels.map((level) => (
          <span key={level.value} className="truncate">
            {level.name}
          </span>
        ))}
      </div>
    </div>
  );
}

function FastModeSwitch({
  option,
  onChange,
  disabled,
}: {
  option: BooleanConfigOption;
  onChange: (configId: string, value: ConfigValue) => void;
  disabled: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0 space-y-0.5">
        <Label htmlFor={id} className="flex items-center gap-1.5 text-xs">
          <Zap className="size-3.5 text-muted-foreground" aria-hidden="true" />
          {option.name}
        </Label>
        {option.description && (
          <p className="text-[11px] leading-snug text-muted-foreground">{option.description}</p>
        )}
      </div>
      <Switch
        id={id}
        checked={option.currentValue}
        disabled={disabled}
        onCheckedChange={(checked) => onChange(option.id, checked)}
      />
    </div>
  );
}

/**
 * What the controls will look like once an agent has reported its options, shown disabled until it
 * has: an agent only offers model and effort inside a session, so there is nothing to choose from
 * before one has been opened with it.
 */
export function ModelSettingsPlaceholder() {
  return (
    <div className="space-y-4" aria-disabled="true">
      <div className="space-y-1.5">
        <Label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Cpu className="size-3.5" aria-hidden="true" />
          Model
        </Label>
        <Select disabled>
          <SelectTrigger className="w-full bg-background" aria-label="Model">
            <SelectValue placeholder="Not available yet" />
          </SelectTrigger>
        </Select>
      </div>
      <div className="space-y-2.5">
        <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Brain className="size-3.5" aria-hidden="true" />
          Effort
        </span>
        <Slider min={0} max={2} step={1} value={[1]} disabled aria-label="Effort" />
      </div>
      <p className="text-xs text-muted-foreground">
        Start a session with this agent once to choose its model and effort.
      </p>
    </div>
  );
}
