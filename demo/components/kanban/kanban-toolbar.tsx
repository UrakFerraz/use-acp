import { Plus, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { isFiltering, type KanbanFilters, NO_FILTERS, PRIORITY_TITLES } from "@/lib/kanban/board";
import { displayFolder } from "@/lib/workspace-folder";
import type { KanbanPriority } from "../../../backend/src/kanban/contract.ts";

const ALL = "all";

/** Search, the priority / run / folder filters, and "Add task" */
export function KanbanToolbar({
  filters,
  folders,
  onFiltersChange,
  onAdd,
}: {
  filters: KanbanFilters;
  folders: string[];
  onFiltersChange: (filters: KanbanFilters) => void;
  onAdd: () => void;
}) {
  const set = <K extends keyof KanbanFilters>(key: K, value: KanbanFilters[K]) =>
    onFiltersChange({ ...filters, [key]: value });

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2">
      <InputGroup className="h-8 w-full sm:w-64">
        <InputGroupAddon>
          <Search />
        </InputGroupAddon>
        <InputGroupInput
          value={filters.search}
          onChange={(event) => set("search", event.target.value)}
          placeholder="Search tasks"
          aria-label="Search tasks"
        />
      </InputGroup>

      <Select
        value={filters.priority}
        onValueChange={(value) => set("priority", value as KanbanFilters["priority"])}
      >
        <SelectTrigger size="sm" className="w-40" aria-label="Priority">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>Any priority</SelectItem>
          {(Object.keys(PRIORITY_TITLES) as KanbanPriority[]).map((priority) => (
            <SelectItem key={priority} value={priority}>
              {PRIORITY_TITLES[priority]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select
        value={filters.run}
        onValueChange={(value) => set("run", value as KanbanFilters["run"])}
      >
        <SelectTrigger size="sm" className="w-40" aria-label="Run">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>Any run state</SelectItem>
          <SelectItem value="active">Waiting or running</SelectItem>
          <SelectItem value="attention">Failed or cancelled</SelectItem>
        </SelectContent>
      </Select>

      {folders.length > 1 && (
        <Select value={filters.folder} onValueChange={(value) => set("folder", value)}>
          <SelectTrigger size="sm" className="w-48" aria-label="Folder">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Every folder</SelectItem>
            {folders.map((folder) => (
              <SelectItem key={folder} value={folder}>
                <span className="font-mono text-xs">{displayFolder(folder, null, 40)}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      {isFiltering(filters) && (
        <Button variant="ghost" size="sm" onClick={() => onFiltersChange(NO_FILTERS)}>
          <X />
          Clear
        </Button>
      )}

      <Button size="sm" className="ml-auto" onClick={onAdd}>
        <Plus />
        Add task
      </Button>
    </div>
  );
}
