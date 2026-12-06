import type { AddressInfo } from "node:net";
import {
  AgentSideConnection,
  type AnyMessage,
  type McpServer,
  type NewSessionRequest,
  PROTOCOL_VERSION,
  type Stream,
} from "@agentclientprotocol/sdk";
import { afterEach, describe, expect, test } from "vitest";
import { type WebSocket, WebSocketServer } from "ws";
import { AcpMember, guardedUrl } from "./acp-member.ts";

describe("guardedUrl", () => {
  test("tags the hub URL with who the member works for and its name", () => {
    expect(
      guardedUrl("ws://localhost:3003/message", { origin: "agents-teams", label: "geo writer" }),
    ).toBe("ws://localhost:3003/message?guard=agents-teams&label=geo+writer");
  });
  test("leaves the URL alone without a guard, or without a URL", () => {
    expect(guardedUrl("ws://localhost:3003/message", undefined)).toBe(
      "ws://localhost:3003/message",
    );
    expect(guardedUrl("", { origin: "software-factory", label: "builder" })).toBe("");
  });
});

/** The server side of one WebSocket as an ACP stream: one JSON-RPC message per text frame. */
function socketStream(socket: WebSocket): Stream {
  return {
    readable: new ReadableStream<AnyMessage>({
      start(controller) {
        socket.on("message", (data) => controller.enqueue(JSON.parse(String(data))));
        socket.on("close", () => controller.close());
      },
    }),
    writable: new WritableStream<AnyMessage>({
      write(message) {
        socket.send(JSON.stringify(message));
      },
    }),
  };
}

/** A minimal ACP agent on a real WebSocket that records every newSession it is asked for. */
async function fakeAgent(): Promise<{ url: string; sessions: NewSessionRequest[] }> {
  const sessions: NewSessionRequest[] = [];
  const server = new WebSocketServer({ port: 0 });
  servers.push(server);
  server.on("connection", (socket) => {
    new AgentSideConnection(
      () => ({
        initialize: async () => ({ protocolVersion: PROTOCOL_VERSION, agentCapabilities: {} }),
        newSession: async (params) => {
          sessions.push(params);
          return { sessionId: `s${sessions.length}` };
        },
        authenticate: async () => ({}),
        prompt: async () => ({ stopReason: "end_turn" }),
        cancel: async () => {},
      }),
      socketStream(socket),
    );
  });
  await new Promise((resolve) => server.once("listening", resolve));
  return { url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`, sessions };
}

const servers: WebSocketServer[] = [];
const members: AcpMember[] = [];

afterEach(async () => {
  for (const member of members.splice(0)) member.close();
  await Promise.all(
    servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))),
  );
});

describe("AcpMember sessions", () => {
  test("open with no MCP servers unless asked: teams, kanban and Newio stay as they were", async () => {
    const agent = await fakeAgent();
    const member = new AcpMember("plain", agent.url, "/tmp/work");
    members.push(member);
    await member.ask("hello");
    expect(agent.sessions).toEqual([{ cwd: "/tmp/work", mcpServers: [] }]);
  });

  test("pass the MCP servers they were given to newSession", async () => {
    const agent = await fakeAgent();
    const mcpServers: McpServer[] = [
      {
        type: "http",
        name: "strapi",
        url: "http://localhost:1337/mcp",
        headers: [{ name: "Authorization", value: "Bearer t" }],
      },
      { name: "playwright", command: "/usr/bin/npx", args: ["@playwright/mcp"], env: [] },
    ];
    const member = new AcpMember("qa", agent.url, "/tmp/work", {}, { mcpServers });
    members.push(member);
    await member.ask("hello");
    expect(agent.sessions[0]?.mcpServers).toEqual(mcpServers);
  });
});
