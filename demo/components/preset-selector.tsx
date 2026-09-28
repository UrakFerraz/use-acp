import type { LucideIcon } from "lucide-react";
import { useId } from "react";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export interface PresetItem {
  id: string;
  name: string;
  description?: string;
}

/**
 * A labeled dropdown over a fixed list of presets (a team, an ADW, a roster, ...), each with an
 * optional description shown as its item title and, while active, under the control. Generalized
 * out of team-selector.tsx so every "pick one of these named things" picker in the sidebar shares
 * one implementation.
 */
export function PresetSelector({
  label,
  icon: Icon,
  items,
  selectedId,
  onChange,
  active,
  disabled,
  inactiveHint,
}: {
  label: string;
  icon?: LucideIcon;
  items: PresetItem[];
  selectedId: string;
  onChange: (id: string) => void;
  /** Whether the agent this preset belongs to is the one currently selected */
  active: boolean;
  disabled?: boolean;
  /** Shown under the control while `active` is false, in place of the selected item's description */
  inactiveHint?: string;
}) {
  const id = useId();
  const selected = items.find((item) => item.id === selectedId);

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="flex items-center gap-1.5 text-xs">
        {Icon && <Icon className="size-3.5 text-muted-foreground" aria-hidden="true" />}
        {label}
      </Label>
      <Select value={selectedId} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id} className="w-full bg-background" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.id} value={item.id} title={item.description}>
              {item.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {(active || inactiveHint) && (
        <p className="text-xs text-muted-foreground">
          {active ? (selected?.description ?? "") : inactiveHint}
        </p>
      )}
    </div>
  );
}
