import { type Response, Router } from "express";
import type { Queryable } from "../db.ts";
import {
  DEFAULT_GUARDIAN_SETTINGS,
  type GuardianHub,
  type GuardianOverview,
  type GuardianSettings,
  type HubGuardianReport,
  interruptSchema,
  killSchema,
  settingsPatchSchema,
} from "../guardian/contract.ts";
import { getGuardianSettings, saveGuardianSettings } from "../queries/guardian.ts";

/**
 * The process guardian across every hub (see demo/PROCESS-GUARDIAN-PLAN.md). Each hub watches its
 * own guarded connections and answers on its own port (demo/hub/server.ts); this puts them
 * together for the page, passes a kill or an interrupt to the hub that owns the process, and keeps
 * the settings, which it pushes to any hub that doesn't have them.
 *
 *  - GET  /api/guardian            every hub's last scan
 *  - POST /api/guardian/scan       every hub scans now
 *  - POST /api/guardian/kill       {port, pid, startTicks}
 *  - POST /api/guardian/interrupt  {port, connection}
 *  - PUT  /api/guardian/settings   any of {enabled, memoryLimitBytes, minAgeMs, autoKill}
 */

export interface GuardianRouterOptions {
  /** The hubs to ask, by port (GUARDIAN_HUB_PORTS) */
  hubPorts: number[];
  host?: string;
  /** How long a hub may take to answer before it counts as offline */
  timeoutMs?: number;
}

interface HubAnswer {
  status: number;
  body: unknown;
}

class HubUnreachable extends Error {}

export function guardianRouter(db: Queryable, options: GuardianRouterOptions): Router {
  const router = Router();
  const host = options.host ?? "127.0.0.1";
  const timeoutMs = options.timeoutMs ?? 3000;

  const callHub = async (
    port: number,
    method: string,
    path: string,
    body?: unknown,
  ): Promise<HubAnswer> => {
    let response: globalThis.Response;
    try {
      response = await fetch(`http://${host}:${port}${path}`, {
        method,
        // JSON, as the hub requires for anything that changes something
        headers: body === undefined ? undefined : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const code = (error as { cause?: { code?: string } }).cause?.code;
      throw new HubUnreachable(
        code === "ECONNREFUSED" ? "not running" : `unreachable (${(error as Error).message})`,
      );
    }
    const text = await response.text();
    try {
      return { status: response.status, body: JSON.parse(text) };
    } catch {
      return { status: response.status, body: text };
    }
  };

  /**
   * One hub's report: a fresh scan or its last one. A hub whose settings differ from the saved
   * ones (it restarted, or started before they were saved) is set first; that also rescans it.
   */
  const readHub = async (
    port: number,
    scan: boolean,
    saved: GuardianSettings | null,
  ): Promise<GuardianHub> => {
    try {
      let answer = await callHub(
        port,
        scan ? "POST" : "GET",
        scan ? "/guardian/scan" : "/guardian",
      );
      if (answer.status === 200 && saved && !sameSettings(reportOf(answer).settings, saved)) {
        answer = await callHub(port, "PUT", "/guardian/settings", saved);
      }
      if (answer.status !== 200) {
        // A hub from before the guardian answers anything but /status with 426
        const why =
          answer.status === 426 ? "has no guardian: restart it" : `answered ${answer.status}`;
        return { port, online: false, error: why };
      }
      return { port, online: true, report: reportOf(answer) };
    } catch (error) {
      if (error instanceof HubUnreachable) return { port, online: false, error: error.message };
      throw error;
    }
  };

  const overview = async (scan: boolean): Promise<GuardianOverview> => {
    const saved = await getGuardianSettings(db);
    const hubs = await Promise.all(options.hubPorts.map((port) => readHub(port, scan, saved)));
    // Nothing saved: show what the hubs actually run with
    const running = hubs.find((hub) => hub.online)?.report.settings;
    return {
      settings: saved ?? running ?? DEFAULT_GUARDIAN_SETTINGS,
      saved: saved !== null,
      hubs,
    };
  };

  /** Passes an action on to the hub that owns it, answering with whatever the hub answered */
  const forward = async (res: Response, port: number, path: string, body: unknown) => {
    if (!options.hubPorts.includes(port)) {
      res.status(404).json({ error: "not_found", message: `No guarded hub on port ${port}` });
      return;
    }
    try {
      const answer = await callHub(port, "POST", path, body);
      res.status(answer.status).json(answer.body);
    } catch (error) {
      if (!(error instanceof HubUnreachable)) throw error;
      res.status(502).json({ error: "hub_unreachable", message: `Hub ${port}: ${error.message}` });
    }
  };

  router.get("/guardian", async (_req, res) => {
    res.json(await overview(false));
  });

  router.post("/guardian/scan", async (_req, res) => {
    res.json(await overview(true));
  });

  router.post("/guardian/kill", async (req, res) => {
    const { port, pid, startTicks } = killSchema.parse(req.body);
    await forward(res, port, "/guardian/kill", { pid, startTicks });
  });

  router.post("/guardian/interrupt", async (req, res) => {
    const { port, connection } = interruptSchema.parse(req.body);
    await forward(res, port, "/guardian/interrupt", { connection });
  });

  router.put("/guardian/settings", async (req, res) => {
    const patch = settingsPatchSchema.parse(req.body);
    // Over the settings the page shows: the saved ones, or before anything is saved what the hubs
    // run. Changing one field must not move the others to defaults nobody saw.
    const { settings } = await overview(false);
    await saveGuardianSettings(db, { ...settings, ...patch });
    // Every hub now differs from the saved settings, so this sets each one
    res.json(await overview(false));
  });

  return router;
}

function reportOf(answer: HubAnswer): HubGuardianReport {
  return answer.body as HubGuardianReport;
}

function sameSettings(a: GuardianSettings | undefined, b: GuardianSettings): boolean {
  return (
    a !== undefined &&
    a.enabled === b.enabled &&
    a.memoryLimitBytes === b.memoryLimitBytes &&
    a.minAgeMs === b.minAgeMs &&
    a.autoKill === b.autoKill
  );
}
