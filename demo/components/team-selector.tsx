import { Users } from "lucide-react";
import { PresetSelector } from "@/components/preset-selector";
import type { TeamSpec } from "../teams-acp/teams.ts";

/**
 * Picks an Agents Teams team, separately from the Agent picker. Choosing one switches to the
 * team agent (demo/teams-acp), which supervises the other agents. A thin wrapper over the
 * generic PresetSelector, kept as its own component so callers don't need to know its shape.
 */
export function TeamSelector({
  teams,
  selectedTeamId,
  onTeamChange,
  active,
  disabled,
}: {
  teams: TeamSpec[];
  selectedTeamId: string;
  onTeamChange: (teamId: string) => void;
  /** Whether the team agent is the one currently selected */
  active: boolean;
  disabled: boolean;
}) {
  return (
    <PresetSelector
      label="Team"
      icon={Users}
      items={teams}
      selectedId={selectedTeamId}
      onChange={onTeamChange}
      active={active}
      disabled={disabled}
      inactiveHint="Picking a team switches to Agents Teams."
    />
  );
}
