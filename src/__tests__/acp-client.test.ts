import type { Agent } from "@agentclientprotocol/sdk";
import { expect, test, vi } from "vitest";
import { ListeningAgent } from "../client/acp-client.js";

// Only the methods under test matter; the rest of Agent is never called
function fakeAgent(overrides: Partial<Agent>): Agent {
  return overrides as Agent;
}

test("deleteSession forwards to the agent and reports start/response", async () => {
  const deleteSession = vi.fn().mockResolvedValue({});
  const onStart = vi.fn();
  const onResponse = vi.fn();
  const agent = new ListeningAgent(fakeAgent({ deleteSession }), {
    on_deleteSession_start: onStart,
    on_deleteSession_response: onResponse,
  });

  await agent.deleteSession({ sessionId: "s1" });

  expect(deleteSession).toHaveBeenCalledWith({ sessionId: "s1" });
  expect(onStart).toHaveBeenCalledWith({ sessionId: "s1" });
  expect(onResponse).toHaveBeenCalledWith({}, { sessionId: "s1" });
});

test("deleteSession throws when the agent cannot delete sessions", async () => {
  const agent = new ListeningAgent(fakeAgent({}), {});
  await expect(agent.deleteSession({ sessionId: "s1" })).rejects.toThrow(
    "Agent does not support deleteSession capability",
  );
});

test("closeSession forwards to the agent", async () => {
  const closeSession = vi.fn().mockResolvedValue({});
  const agent = new ListeningAgent(fakeAgent({ closeSession }), {});

  await agent.closeSession({ sessionId: "s1" });

  expect(closeSession).toHaveBeenCalledWith({ sessionId: "s1" });
});

test("setSessionConfigOption forwards to the agent and reports start/response", async () => {
  const configOptions = [
    { id: "model", name: "Model", type: "select", currentValue: "opus", options: [] },
  ];
  const setSessionConfigOption = vi.fn().mockResolvedValue({ configOptions });
  const onStart = vi.fn();
  const onResponse = vi.fn();
  const agent = new ListeningAgent(fakeAgent({ setSessionConfigOption }), {
    on_setSessionConfigOption_start: onStart,
    on_setSessionConfigOption_response: onResponse,
  });
  const params = { sessionId: "s1", configId: "model", value: "opus" };

  const response = await agent.setSessionConfigOption(params);

  expect(setSessionConfigOption).toHaveBeenCalledWith(params);
  expect(onStart).toHaveBeenCalledWith(params);
  expect(onResponse).toHaveBeenCalledWith({ configOptions }, params);
  expect(response).toEqual({ configOptions });
});

test("setSessionConfigOption throws when the agent has no config options", async () => {
  const agent = new ListeningAgent(fakeAgent({}), {});
  await expect(
    agent.setSessionConfigOption({ sessionId: "s1", configId: "model", value: "opus" }),
  ).rejects.toThrow("Agent does not support setSessionConfigOption capability");
});
