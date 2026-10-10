/**
 * What a prompt response's `_meta` says about the turn's usage, for the agents that say. On its
 * own, with no imports, so the tab and the Node senders (the Newio connector) read it alike.
 */
export interface UsageDetail {
  /** Set only when the usage is the conversation's running total, not the turn's */
  usage_scope?: "session_cumulative";
  /** Model calls the turn took */
  model_calls?: number;
  /** The model that answered: the one the turn's own usage is for */
  model_exact?: string;
}

/** Tokens in ACP's shape, without importing the SDK's type here */
export interface ModelUsage {
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  cachedReadTokens: number;
  cachedWriteTokens: number;
  totalTokens: number;
}

/** What a model other than the turn's own spent during the turn */
export interface ExtraModel {
  model: string;
  usage: ModelUsage;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The agy bridge's own note on a turn (demo/agy-acp/index.ts) */
const AGY_META_KEY = "use-acp/agy";

export function usageDetail(meta: Record<string, unknown> | null | undefined): UsageDetail {
  const detail: UsageDetail = {};
  if (!meta) return detail;

  const agy = meta[AGY_META_KEY];
  if (isRecord(agy)) {
    if (agy.usageScope === "session_cumulative") detail.usage_scope = "session_cumulative";
    if (typeof agy.modelTurns === "number" && agy.modelTurns > 0) {
      detail.model_calls = agy.modelTurns;
    }
  }

  const { main } = claudeModels(meta);
  if (main) detail.model_exact = main;

  return detail;
}

const count = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;

/**
 * claude-agent-acp's `quota`: what each model spent during the turn, and the turn's own figure.
 * The turn's usage is one model's alone (the one whose total the turn's total is); any other
 * model there (the small model Claude Code calls on the side, or a sub-agent's) spent its tokens
 * on top, and nothing else reports them.
 */
function claudeModels(meta: Record<string, unknown>): { main?: string; extra: ExtraModel[] } {
  const quota = meta.quota;
  if (!isRecord(quota) || !Array.isArray(quota.model_usage)) return { extra: [] };
  const entries = quota.model_usage.flatMap((entry) =>
    isRecord(entry) && typeof entry.model === "string" && entry.model
      ? [{ model: entry.model, tokens: isRecord(entry.token_count) ? entry.token_count : {} }]
      : [],
  );
  if (entries.length === 0) return { extra: [] };
  if (entries.length === 1) return { main: entries[0]?.model, extra: [] };

  const turnTotal = isRecord(quota.token_count) ? quota.token_count.totalTokens : undefined;
  const main = entries.find((entry) => entry.tokens.totalTokens === turnTotal);
  // Without the turn's own figure there is no telling which model the usage is for
  if (!main) return { extra: [] };
  return {
    main: main.model,
    extra: entries
      .filter((entry) => entry !== main)
      .map(({ model, tokens }) => ({
        model,
        usage: {
          inputTokens: count(tokens.inputTokens),
          outputTokens: count(tokens.outputTokens),
          thoughtTokens: count(tokens.reasoningOutputTokens),
          cachedReadTokens: count(tokens.cachedInputTokens),
          cachedWriteTokens: count(tokens.cachedWriteTokens),
          totalTokens: count(tokens.totalTokens),
        },
      })),
  };
}

/** The models that spent tokens during a turn besides the one its usage is for. */
export function extraModels(meta: Record<string, unknown> | null | undefined): ExtraModel[] {
  return meta ? claudeModels(meta).extra : [];
}

/** The model a `usage_update` says is answering (claude-agent-acp's `_claude/model`). */
export function snapshotModel(meta: Record<string, unknown> | null | undefined): string | null {
  const model = meta?.["_claude/model"];
  return typeof model === "string" && model ? model : null;
}
