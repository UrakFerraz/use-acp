import { expect, test } from "vitest";
import type { Connection } from "../../src/state/types.js";
import { droppedAgentIds } from "./agent-liveness.js";

const connection = (status: Connection["state"]["status"], url: string): Connection => ({
  url,
  state: { status },
  capabilities: null,
});

test("agents whose connection dropped or failed, the custom one by the URL typed", () => {
  const agents = [
    { id: "claude", wsUrl: "ws://a" },
    { id: "codex", wsUrl: "ws://b" },
    { id: "opencode", wsUrl: "ws://c" },
    { id: "agy", wsUrl: "ws://d" },
    { id: "custom", wsUrl: "" },
  ];
  expect(
    droppedAgentIds(
      {
        "ws://a": connection("connected", "ws://a"),
        "ws://b": connection("disconnected", "ws://b"),
        "ws://c": connection("error", "ws://c"),
        "ws://d": connection("connecting", "ws://d"),
        "ws://mine": connection("disconnected", "ws://mine"),
      },
      agents,
      "ws://mine",
    ),
  ).toEqual(["codex", "opencode", "custom"]);
});

test("an agent never connected to is not a dropped one", () => {
  expect(droppedAgentIds({}, [{ id: "claude", wsUrl: "ws://a" }], "")).toEqual([]);
});
