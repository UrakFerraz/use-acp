import { Users } from "lucide-react";
import { useId } from "react";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { TeamSpec } from "../teams-acp/teams.ts";

/**
 * Picks an Agents Teams team, separately from the Agent picker. Choosing one switches to the
 * team agent (demo/teams-acp), which supervises the other agents.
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
  const id = useId();
  const selected = teams.find((team) => team.id === selectedTeamId);

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="flex items-center gap-1.5 text-xs">
        <Users className="size-3.5 text-muted-foreground" aria-hidden="true" />
        Team
      </Label>
      <Select value={selectedTeamId} onValueChange={onTeamChange} disabled={disabled}>
        <SelectTrigger id={id} className="w-full bg-background" aria-label="Team">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {teams.map((team) => (
            <SelectItem key={team.id} value={team.id} title={team.description}>
              {team.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">
        {active
          ? (selected?.description ?? "The team answering your prompts.")
          : "Pick a team to switch from the agent above to the team."}
      </p>
    </div>
  );
}
