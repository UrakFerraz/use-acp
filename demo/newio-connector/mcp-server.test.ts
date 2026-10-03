// @vitest-environment node
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

/** A stand-in for /api/newio/agent: records what the MCP server sends */
function body(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
  });
}

describe("the built-in MCP server (stdio)", () => {
  let server: Server;
  let child: ChildProcess;
  let dir: string;
  const seen: Array<{
    method: string;
    url: string;
    headers: Record<string, unknown>;
    body: string;
  }> = [];
  const replies = new Map<number, Record<string, unknown>>();
  let nextId = 1;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "newio-mcp-"));
    await writeFile(path.join(dir, "report.txt"), "hello");
    server = createServer(async (req, res) => {
      const data = await body(req);
      seen.push({
        method: req.method ?? "",
        url: req.url ?? "",
        headers: req.headers,
        body: data.toString(),
      });
      res.setHeader("content-type", "application/json");
      if (req.url === "/api/newio/agent/tools" && req.method === "GET") {
        res.end(
          JSON.stringify({
            tools: [{ name: "send_message", description: "x", inputSchema: { type: "object" } }],
          }),
        );
      } else if (req.url === "/api/newio/agent/attachments" && req.method === "POST") {
        res.statusCode = 201;
        res.end(JSON.stringify({ attachment: { key: "key-1", filename: "report.txt" } }));
      } else if (req.url === "/api/newio/agent/tools/send_message") {
        res.end(JSON.stringify({ result: { messageId: "m1", echo: JSON.parse(data.toString()) } }));
      } else if (req.url === "/api/newio/agent/tools/download_attachment") {
        res.end(JSON.stringify({ result: { key: "key-9", filename: "shot.png" } }));
      } else if (req.url === "/api/newio/agent/attachments/key-9") {
        res.setHeader("content-type", "image/png");
        res.end("PNGDATA");
      } else if (req.url === "/api/newio/agent/tools/create_dm") {
        res.statusCode = 403;
        res.end(JSON.stringify({ error: "forbidden", message: "You can't DM @x" }));
      } else {
        res.statusCode = 404;
        res.end("{}");
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    child = spawn(process.execPath, [path.join(import.meta.dirname, "mcp-server.ts")], {
      cwd: dir,
      env: {
        ...process.env,
        NEWIO_API: `http://127.0.0.1:${port}/api/newio`,
        NEWIO_AGENT_TOKEN: "agent-token",
        NEWIO_SESSION_KEY: "ws:w1",
      },
      stdio: ["pipe", "pipe", "inherit"],
    });
    createInterface({ input: child.stdout as NodeJS.ReadableStream }).on("line", (line) => {
      const message = JSON.parse(line) as { id: number };
      replies.set(message.id, message);
    });
  });

  afterAll(async () => {
    child.kill();
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });

  async function rpc(method: string, params: Record<string, unknown> = {}) {
    const id = nextId++;
    child.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    const started = Date.now();
    while (!replies.has(id)) {
      if (Date.now() - started > 5000) throw new Error(`no reply to ${method}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return replies.get(id) as { result?: Record<string, unknown>; error?: { code: number } };
  }

  test("initializes as a tools-only server, agreeing on the protocol version", async () => {
    const reply = await rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "t" },
    });
    expect(reply.result).toMatchObject({
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "newio" },
    });
  });

  test("lists the session's tools from the backend, presenting its token and session key", async () => {
    const reply = await rpc("tools/list");
    expect((reply.result?.tools as Array<{ name: string }>).map((t) => t.name)).toEqual([
      "send_message",
    ]);
    const call = seen.find((s) => s.url === "/api/newio/agent/tools");
    expect(call?.headers).toMatchObject({
      authorization: "Bearer agent-token",
      "x-newio-session": "ws:w1",
    });
  });

  test("uploads local attachments first and sends their keys", async () => {
    const reply = await rpc("tools/call", {
      name: "send_message",
      arguments: { text: "here", attachments: ["report.txt"] },
    });
    const text = (reply.result?.content as Array<{ text: string }>)[0]?.text ?? "";
    expect(JSON.parse(text).echo).toEqual({ arguments: { text: "here", attachments: ["key-1"] } });
    const upload = seen.find((s) => s.url === "/api/newio/agent/attachments");
    expect(upload?.body).toBe("hello");
    expect(upload?.headers["x-filename"]).toBe("report.txt");
  });

  test("downloads an attachment to the agent's disk", async () => {
    const reply = await rpc("tools/call", {
      name: "download_attachment",
      arguments: { key: "key-9" },
    });
    const result = JSON.parse((reply.result?.content as Array<{ text: string }>)[0]?.text ?? "{}");
    expect(result.path).toBe(path.join(dir, ".newio", "attachments", "shot.png"));
    expect(await readFile(result.path, "utf8")).toBe("PNGDATA");
  });

  test("a refused call comes back as a tool error, not a protocol error", async () => {
    const reply = await rpc("tools/call", { name: "create_dm", arguments: { username: "x" } });
    expect(reply.result).toMatchObject({
      isError: true,
      content: [{ type: "text", text: "You can't DM @x" }],
    });
  });

  test("an unknown method is a JSON-RPC error", async () => {
    expect((await rpc("resources/list")).error?.code).toBe(-32601);
  });
});
