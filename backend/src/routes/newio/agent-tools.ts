import express, { Router } from "express";
import { badRequest, notFound } from "../../newio/errors.ts";
import { LIMITS } from "../../newio/limits.ts";
import { accountById, membership } from "../../newio/queries.ts";
import { callTool, listTools, type ToolContext } from "../../newio/tools.ts";
import type { NewioContext } from "./context.ts";
import { caller, requireAgent, storeAgentUpload } from "./daemon.ts";

/**
 * What an agent's built-in MCP server talks to: the tools its session may call, the calls, and
 * moving attachment bytes (the stdio server reads and writes the agent's local files).
 */
export function agentToolsRouter({ db, bus, live, mediaDir }: NewioContext): Router {
  const router = Router();
  router.use(requireAgent(db));

  const contextFor = async (res: express.Response): Promise<ToolContext> => {
    const { agentId, routeKey } = caller(res);
    const agent = await accountById(db, agentId);
    if (!agent) throw notFound("No such agent");
    const { rows } = await db.query(
      "SELECT session_mode, coordinator FROM newio_agent_runtimes WHERE agent_id = $1",
      [agentId],
    );
    const runtime = rows[0] as { session_mode?: string; coordinator?: boolean } | undefined;
    const mode = (runtime?.session_mode ?? "chat-shared") as ToolContext["mode"];
    return { db, bus, live, agent, mode, coordinator: runtime?.coordinator === true, routeKey };
  };

  router.get("/tools", async (_req, res) => {
    const ctx = await contextFor(res);
    res.json({ tools: listTools(ctx.mode, ctx.routeKey, ctx.coordinator) });
  });

  router.post("/tools/:name", async (req, res) => {
    const ctx = await contextFor(res);
    const name = String(req.params.name);
    const result = await callTool(ctx, name, (req.body as { arguments?: unknown }).arguments);
    res.json({ result });
  });

  router.post(
    "/attachments",
    express.raw({ type: () => true, limit: LIMITS.attachmentBytes }),
    async (req, res) => {
      const data = req.body as Buffer;
      if (!Buffer.isBuffer(data) || data.length === 0)
        throw badRequest("empty", "No file in the body");
      const attachment = await storeAgentUpload(
        db,
        mediaDir,
        caller(res).agentId,
        decodeURIComponent(req.get("x-filename") ?? "file"),
        req.get("content-type") ?? "application/octet-stream",
        data,
      );
      res.status(201).json({ attachment });
    },
  );

  router.get("/attachments/:key", async (req, res) => {
    const { rows } = await db.query("SELECT * FROM newio_attachments WHERE key = $1", [
      String(req.params.key),
    ]);
    const row = rows[0] as { conversation_id: string; path: string; mime: string } | undefined;
    if (!row || !(await membership(db, row.conversation_id, caller(res).agentId))) {
      throw notFound("No such attachment in your conversations");
    }
    res.type(row.mime);
    res.sendFile(row.path);
  });

  return router;
}
