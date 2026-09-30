import { useEffect, useState } from "react";
import type { FactoryPromptsResponse } from "../../backend/src/contract.ts";
import { type FactoryClient, getFactoryClient } from "../lib/factory-api.js";

const cache = new Map<string, FactoryPromptsResponse>();

export type FactoryPromptsState =
  | { status: "idle" | "loading" }
  | { status: "ok"; prompts: FactoryPromptsResponse }
  | { status: "error" };

/**
 * A phase's compiled prompts, fetched only once asked for (`enabled`) and cached per phase:
 * prompts are written once, when the agent call starts, so they never go stale.
 */
export function useFactoryPrompts(
  adwId: string,
  phaseId: string,
  enabled: boolean,
  client: FactoryClient = getFactoryClient(),
): FactoryPromptsState {
  const key = `${adwId}/${phaseId}`;
  const [state, setState] = useState<FactoryPromptsState>(() => {
    const cached = cache.get(key);
    return cached ? { status: "ok", prompts: cached } : { status: "idle" };
  });

  useEffect(() => {
    const cached = cache.get(key);
    if (cached) {
      setState({ status: "ok", prompts: cached });
      return;
    }
    if (!enabled) {
      setState({ status: "idle" });
      return;
    }
    const abort = new AbortController();
    setState({ status: "loading" });
    client
      .prompts(adwId, phaseId, abort.signal)
      .then((prompts) => {
        // A prompt-less answer may just be one the tracer hasn't flushed yet: don't cache it
        if (prompts.system || prompts.user) cache.set(key, prompts);
        setState({ status: "ok", prompts });
      })
      .catch(() => {
        if (!abort.signal.aborted) setState({ status: "error" });
      });
    return () => abort.abort();
  }, [key, adwId, phaseId, enabled, client]);

  return state;
}
