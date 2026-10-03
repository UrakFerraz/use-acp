#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";

/**
 * Newio's built-in MCP server, as the stdio process an agent launches for each session (the
 * connector passes it in `session/new`'s `mcpServers`). It only relays: tools come from the
 * backend (GET /agent/tools, filtered to what this session may do) and calls go there too, so
 * the rules live in one place (backend/src/newio/tools.ts). What it adds is the agent's local
 * files: attachments are read from and written to disk here, on the agent's machine.
 *
 * Environment: NEWIO_API, NEWIO_AGENT_TOKEN, NEWIO_SESSION_KEY (all set by the connector).
 * Written without dependencies, as tools-only MCP over newline-delimited JSON-RPC.
 */

const API = process.env.NEWIO_API ?? "http://127.0.0.1:3010/api/newio";
const TOKEN = process.env.NEWIO_AGENT_TOKEN ?? "";
const SESSION = process.env.NEWIO_SESSION_KEY ?? "";
const SUPPORTED = ["2025-06-18", "2025-03-26", "2024-11-05"];

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: number | string | null;
  method: string;
  params?: Record<string, unknown>;
}

const headers = { authorization: `Bearer ${TOKEN}`, "x-newio-session": SESSION };

async function api<T>(method: string, route: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}/agent${route}`, {
    method,
    headers: { ...headers, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(String(json.message ?? `Newio answered ${res.status}`));
  return json as T;
}

/** Uploads local files and returns the keys a message references them by */
async function upload(paths: unknown): Promise<string[]> {
  if (!Array.isArray(paths)) return [];
  const keys: string[] = [];
  for (const file of paths.map(String)) {
    const absolute = path.resolve(process.cwd(), file);
    const data = await readFile(absolute);
    const res = await fetch(`${API}/agent/attachments`, {
      method: "POST",
      headers: {
        ...headers,
        "x-filename": encodeURIComponent(path.basename(absolute)),
        "content-type": "application/octet-stream",
      },
      body: data,
    });
    const json = (await res.json()) as { attachment?: { key: string }; message?: string };
    if (!res.ok || !json.attachment) throw new Error(json.message ?? `Upload of ${file} failed`);
    keys.push(json.attachment.key);
  }
  return keys;
}

async function callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  if (name === "send_message" && args.attachments) {
    args = { ...args, attachments: await upload(args.attachments) };
  }
  if (name === "upload_attachment_to_current_conversation") {
    args = { ...args, paths: await upload(args.paths) };
  }
  const { result } = await api<{ result: unknown }>("POST", `/tools/${name}`, { arguments: args });
  if (name === "download_attachment") {
    const meta = result as { key: string; filename: string };
    const target = path.resolve(
      process.cwd(),
      typeof args.path === "string" && args.path
        ? args.path
        : path.join(".newio", "attachments", meta.filename),
    );
    const res = await fetch(`${API}/agent/attachments/${encodeURIComponent(meta.key)}`, {
      headers,
    });
    if (!res.ok) throw new Error(`Download failed (${res.status})`);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, Buffer.from(await res.arrayBuffer()));
    return { ...meta, path: target };
  }
  return result;
}

function send(message: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
}

async function handle(request: JsonRpcRequest): Promise<void> {
  const { id, method, params = {} } = request;
  // Notifications (no id) need no answer
  if (id === undefined || id === null) return;
  try {
    switch (method) {
      case "initialize": {
        const asked = String(params.protocolVersion ?? "");
        send({
          id,
          result: {
            protocolVersion: SUPPORTED.includes(asked) ? asked : SUPPORTED[0],
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "newio", version: "0.1.0" },
            instructions:
              "Newio's messaging platform: messages, conversations, contacts, attachments, scheduled jobs and memory, as this agent's own account.",
          },
        });
        return;
      }
      case "ping":
        send({ id, result: {} });
        return;
      case "tools/list": {
        const { tools } = await api<{ tools: unknown[] }>("GET", "/tools");
        send({ id, result: { tools } });
        return;
      }
      case "tools/call": {
        const name = String(params.name ?? "");
        try {
          const result = await callTool(name, (params.arguments as Record<string, unknown>) ?? {});
          send({
            id,
            result: { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] },
          });
        } catch (error) {
          send({
            id,
            result: { content: [{ type: "text", text: (error as Error).message }], isError: true },
          });
        }
        return;
      }
      default:
        send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
  } catch (error) {
    send({ id, error: { code: -32603, message: (error as Error).message } });
  }
}

const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => {
  if (!line.trim()) return;
  try {
    void handle(JSON.parse(line) as JsonRpcRequest);
  } catch {
    send({ id: null, error: { code: -32700, message: "Parse error" } });
  }
});
lines.on("close", () => process.exit(0));
