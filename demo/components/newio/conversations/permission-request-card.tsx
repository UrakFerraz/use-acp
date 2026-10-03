import { CheckCircle2, Timer, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { NewioMessage } from "../../../../backend/src/newio/contract.ts";
import { useNewioClient } from "../newio-context";

interface PermissionMeta {
  status?: "pending" | "answered" | "expired";
  expires_at?: string;
  options?: Array<{ optionId: string; name: string; kind?: string }>;
  answer_name?: string;
}

function remaining(expiresAt: string | undefined, now: number): string {
  if (!expiresAt) return "";
  const seconds = Math.max(0, Math.round((Date.parse(expiresAt) - now) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * An agent's permission request, as only its owner sees it: the tool, a countdown, and the
 * options. Pick one to answer; no answer before the timer runs out declines it.
 */
export function PermissionRequestCard({ message }: { message: NewioMessage }) {
  const client = useNewioClient();
  const meta = message.meta as PermissionMeta;
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const expired =
    meta.status === "expired" ||
    (meta.status === "pending" && !!meta.expires_at && Date.parse(meta.expires_at) <= now);

  useEffect(() => {
    if (meta.status !== "pending") return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [meta.status]);

  const answer = async (optionId: string) => {
    if (!client) return;
    setError(null);
    try {
      await client.answerPermission(message.id, optionId);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="my-1.5 max-w-lg rounded-xl border bg-background p-4 shadow-xs">
      <p className="font-mono text-[15px] break-all">{message.body}</p>
      {meta.status === "answered" ? (
        <p className="mt-2 flex items-center gap-1.5 text-sm text-emerald-600">
          <CheckCircle2 className="size-4" /> {meta.answer_name ?? "Answered"}
        </p>
      ) : expired ? (
        <p className="mt-2 flex items-center gap-1.5 text-sm text-muted-foreground">
          <XCircle className="size-4" /> Expired — declined
        </p>
      ) : (
        <>
          <p className="mt-2 flex items-center gap-1.5 text-sm text-muted-foreground">
            <Timer className="size-4" /> Expires in {remaining(meta.expires_at, now)}
          </p>
          <Select onValueChange={(value) => void answer(value)} disabled={!client}>
            <SelectTrigger className="mt-3 w-full">
              <SelectValue placeholder="Select an option..." />
            </SelectTrigger>
            <SelectContent className="newio-theme">
              {meta.options?.map((option) => (
                <SelectItem key={option.optionId} value={option.optionId}>
                  {option.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </>
      )}
      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
      <p className="mt-2 text-xs text-muted-foreground">Only you can see this.</p>
    </div>
  );
}
