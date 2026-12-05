import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { GuardianOverview, GuardianSettings } from "../../backend/src/guardian/contract.ts";
import { type GuardianClient, getGuardianClient } from "../lib/guardian/api.ts";
import { flaggedRows, newlyFlagged, ORIGIN_NAMES } from "../lib/guardian/view-model.ts";

export type GuardianStatus = "loading" | "ok" | "offline";

export interface Guardian {
  status: GuardianStatus;
  overview: GuardianOverview | null;
  /** Flagged processes across every hub: the sidebar's badge */
  flaggedCount: number;
  refresh: () => Promise<void>;
  scan: () => Promise<void>;
  kill: (port: number, pid: number, startTicks: number) => Promise<number[]>;
  interrupt: (port: number, connection: string) => Promise<void>;
  updateSettings: (patch: Partial<GuardianSettings>) => Promise<void>;
}

export interface UseGuardianOptions {
  pollMs?: number;
  client?: GuardianClient;
  /** Opens the Process Guardian page, from a toast */
  onOpen?: () => void;
}

/**
 * The process guardian's state from /api/guardian, polled while the page is visible: the hubs
 * scan once a minute on their own, so this only reads. A process flagged for the first time is
 * announced once, with a toast, on whatever screen is open.
 */
export function useGuardian(options: UseGuardianOptions = {}): Guardian {
  const { pollMs = 10_000, client = getGuardianClient(), onOpen } = options;
  const [status, setStatus] = useState<GuardianStatus>("loading");
  const [overview, setOverview] = useState<GuardianOverview | null>(null);
  const seen = useRef(new Set<string>());
  const openRef = useRef(onOpen);
  useEffect(() => {
    openRef.current = onOpen;
  }, [onOpen]);

  const show = useCallback((next: GuardianOverview) => {
    setOverview(next);
    setStatus("ok");
    const fresh = newlyFlagged(seen.current, next);
    const first = fresh[0];
    if (!first) return;
    const who = `${ORIGIN_NAMES[first.process.owner.origin]} · ${first.process.owner.label}`;
    toast.warning(
      fresh.length === 1
        ? `A process looks stuck: ${first.process.comm} (${who})`
        : `${fresh.length} processes look stuck`,
      {
        description: "The Process Guardian flagged it. Nothing is ended unless you say so.",
        action: openRef.current ? { label: "Open", onClick: () => openRef.current?.() } : undefined,
      },
    );
  }, []);

  const refresh = useCallback(async () => {
    try {
      show(await client.overview());
    } catch {
      setStatus("offline");
    }
  }, [client, show]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, pollMs);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh, pollMs]);

  const scan = useCallback(async () => {
    show(await client.scan());
  }, [client, show]);

  const kill = useCallback(
    async (port: number, pid: number, startTicks: number) => {
      const pids = await client.kill(port, pid, startTicks);
      // The process gets SIGTERM now; a scan shows it ending, or gone
      await refresh();
      return pids;
    },
    [client, refresh],
  );

  const interrupt = useCallback(
    async (port: number, connection: string) => {
      await client.interrupt(port, connection);
      await refresh();
    },
    [client, refresh],
  );

  const updateSettings = useCallback(
    async (patch: Partial<GuardianSettings>) => {
      show(await client.updateSettings(patch));
    },
    [client, show],
  );

  return {
    status,
    overview,
    flaggedCount: flaggedRows(overview).length,
    refresh,
    scan,
    kill,
    interrupt,
    updateSettings,
  };
}
