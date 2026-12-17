import type { ChangeCapture, ChangeSet } from "../changes.ts";
import type { DevServers } from "../dev-servers.ts";
import type { MemoryReader } from "../memory-guard.ts";
import type { QualityResult } from "../quality.ts";
import type { Run } from "../runner.ts";
import type { ReleaseEnv } from "./lp-release.ts";

/** What the engineer asked for, and the ADW's own flags. */
export interface AdwInput {
  /** The request, inline text (a prompt file's contents once resolved) */
  prompt: string;
  /** adw_prompt's --agent: the agent the request goes straight to */
  agent?: string;
  /** adw_document's --base: the ref the change is measured against */
  base?: string;
  /** --branch: the aos/* branch a launchpad run works on and pushes (the Kanban card's) */
  branch?: string;
}

/**
 * Everything an ADW reaches outside the run itself, injected so an ADW's control flow can be
 * tested without a real test suite or git history behind it.
 */
export interface AdwEnv {
  run: Run;
  quality: {
    runTests(): Promise<QualityResult>;
    runQuality(): Promise<QualityResult>;
  };
  changes: {
    capture(params: ChangeCapture): Promise<ChangeSet>;
  };
  git: {
    /** The full sha a ref resolves to */
    rev(ref: string): Promise<string>;
  };
  /** The workspace's running dev servers: the design-system ADWs check their work in them */
  site?: DevServers;
  /** Free memory, read before a design-system run starts; left out, nothing is checked */
  memory?: MemoryReader;
  /** The deployer and production, for lp_release */
  release?: ReleaseEnv;
}

export interface AdwResult {
  /** The ADW's own acceptance test (the suite came back green, the reviewer approved) */
  accepted: boolean;
  /** Why the run wasn't accepted; ignored when it was */
  reason?: string;
  /**
   * What the engineer should know however the run ended, said in the chat after its closing
   * line (a landing's missing components and where they are documented)
   */
  note?: string;
  /** What the run left for whoever started it (the Kanban card) to act on, sent with its closing line */
  outputs?: AdwOutputs;
}

/** A run's results a program reads (see FACTORY_OUTPUTS_KEY in demo/lib/factory-meta.ts) */
export interface AdwOutputs {
  /** The launchpad branch the run pushed for review */
  branch?: string;
  /**
   * What lp_release put in production: the sha now running, the tag running before it, production's
   * branch before it (ahead of `from` when commits were pushed and never deployed alone), where
   */
  released?: { sha: string; from: string; base: string; url: string };
  /** lp_revert: production is back at `to`, `from` undone */
  reverted?: { from: string; to: string };
}

/**
 * One ADW's whole logic (upstream's `main`): drives its phases through `env.run` and reports
 * whether the work was accepted. A thrown error (a failed phase, a gate that never passed, a
 * permission breach, cancellation) propagates to index.ts, which finishes the run as failed.
 * Returning `{accepted: false}` is instead a legitimate outcome -- tests still red, or a reviewer
 * still unsatisfied, after every retry budget is spent.
 */
export type AdwFn = (env: AdwEnv, input: AdwInput) => Promise<AdwResult>;
