import type { PermissionOption } from "@agentclientprotocol/sdk";
import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { IdentifiedPermissionRequest } from "../../src/client/acp-client.js";
import { ToolCallCard } from "./tool-call.js";

export function PermissionRequest({
  request,
  onSelect,
}: {
  request: IdentifiedPermissionRequest;
  onSelect: (option: PermissionOption) => void;
}) {
  return (
    <Card className="gap-3 border-warning/50 bg-warning/5 px-4 py-3 shadow-none">
      <div className="flex items-center gap-2 text-sm font-medium">
        <ShieldAlert className="size-4 text-warning" aria-hidden="true" />
        Permission requested
      </div>
      <ToolCallCard toolCall={request.toolCall} defaultOpen className="bg-background" />
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
        {request.options.map((option) => (
          <Button
            key={option.optionId}
            size="sm"
            variant={option.kind.startsWith("reject") ? "outline" : "default"}
            onClick={() => onSelect(option)}
          >
            {option.name}
          </Button>
        ))}
      </div>
    </Card>
  );
}
