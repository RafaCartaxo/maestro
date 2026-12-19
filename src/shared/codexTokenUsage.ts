import type { UsageStats } from './types';

/**
 * Token accounting for Codex CLI rollout transcripts.
 *
 * Codex reports usage in two shapes and only one of them is incremental:
 *
 * - `turn.completed` carries `usage` for THAT turn (legacy / app-server format).
 * - `event_msg` + `payload.type === 'token_count'` carries
 *   `info.last_token_usage` for that turn AND `info.total_token_usage`, which is
 *   the running SESSION TOTAL.
 *
 * Summing `total_token_usage` across events is the trap: a session with N turns
 * then reports 1+2+...+N times its real tokens, so cost grows with the SQUARE of
 * the conversation length. On a real corpus that inflated 1.3B input tokens into
 * 75B and turned a ~$350 estimate into ~$250,000, which is why Codex could
 * outrank Claude on a dashboard driven almost entirely by Claude agents.
 *
 * Every Codex transcript scan goes through this accumulator so the three call
 * sites that used to hand-roll the sum cannot disagree again. No Electron
 * imports, so the CLI can bundle it.
 */

/** Per-turn usage as it appears on `turn.completed` and `info.last_token_usage`. */
export interface CodexUsageRecord {
	input_tokens?: number;
	output_tokens?: number;
	cached_input_tokens?: number;
	reasoning_output_tokens?: number;
	total_tokens?: number;
}

/** The `info` object on a `token_count` event payload. */
export interface CodexTokenCountInfo {
	total_token_usage?: CodexUsageRecord | null;
	last_token_usage?: CodexUsageRecord | null;
	model_context_window?: number;
	last_usage_includes_reasoning?: boolean;
}

/** Local rollout reading, including an API-equivalent estimate when calls were priceable. */
export interface CodexRecentUsage extends CodexTokenCountInfo {
	sampleTimestamp?: string;
	model?: string;
	estimatedCostUsd?: number;
	estimatePartial?: boolean;
}

/** Decode the single-call context sample shared by stdout and rollout readers. */
export function codexContextSample(
	call: CodexUsageRecord | null | undefined,
	sampleTimestamp?: string
): UsageStats['absoluteUsage'] {
	const inputTokens = call?.input_tokens;
	const outputTokens = call?.output_tokens;
	if (
		typeof inputTokens !== 'number' ||
		!Number.isFinite(inputTokens) ||
		inputTokens <= 0 ||
		typeof outputTokens !== 'number' ||
		!Number.isFinite(outputTokens) ||
		outputTokens < 0
	) {
		return undefined;
	}

	return {
		inputTokens,
		outputTokens,
		cacheReadInputTokens: call?.cached_input_tokens ?? 0,
		cacheCreationInputTokens: 0,
		reasoningTokens: call?.reasoning_output_tokens ?? 0,
		lastCall: true,
		...(typeof sampleTimestamp === 'string' && Number.isFinite(Date.parse(sampleTimestamp))
			? { sampleTimestamp }
			: {}),
	};
}

function num(value: unknown): number {
	return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** Normalize output for both rollout formats and the live cost estimate. */
export function codexOutputTokens(usage: CodexUsageRecord, includesReasoning?: boolean): number {
	const output = num(usage.output_tokens);
	const alreadyIncluded =
		includesReasoning ??
		(usage.total_tokens == null || usage.total_tokens === num(usage.input_tokens) + output);
	return output + (alreadyIncluded ? 0 : num(usage.reasoning_output_tokens));
}

/** Whether two cumulative usage records report the same totals. */
function sameUsage(a: CodexUsageRecord, b: CodexUsageRecord): boolean {
	return (
		num(a.input_tokens) === num(b.input_tokens) &&
		num(a.cached_input_tokens) === num(b.cached_input_tokens) &&
		num(a.output_tokens) === num(b.output_tokens) &&
		num(a.reasoning_output_tokens) === num(b.reasoning_output_tokens) &&
		num(a.total_tokens) === num(b.total_tokens)
	);
}

/**
 * Accumulates a Codex session's real token totals from its rollout events.
 *
 * Reasoning output is already INSIDE `output_tokens` (Codex's own
 * `blended_total` is non-cached input plus output, with no reasoning term, and
 * `total_tokens` equals `input_tokens + output_tokens`), so it is never added a
 * second time. `cachedTokens` stays a SUBSET of `inputTokens`, matching how
 * Codex reports it. Pricing accounts for that via `CACHE_READ_SUBSET_OF_INPUT`
 * in `modelPricing`.
 */
export class CodexTokenCounts {
	private input = 0;
	private output = 0;
	private cached = 0;
	private sawAny = false;
	/** Last `total_token_usage` seen, for the delta fallback below. */
	private previousTotal: CodexUsageRecord | null = null;

	/** Add a per-turn usage record (`turn.completed.usage`). */
	addTurn(usage: CodexUsageRecord | null | undefined, includesReasoning?: boolean): void {
		if (!usage) return;
		this.input += num(usage.input_tokens);
		this.output += codexOutputTokens(usage, includesReasoning);
		this.cached += num(usage.cached_input_tokens);
		this.sawAny = true;
	}

	/**
	 * Add a `token_count` event. Prefers `last_token_usage` (the turn's own
	 * numbers). When only the cumulative `total_token_usage` is present, adds the
	 * delta since the previous event instead of the whole running total; a total
	 * that moves BACKWARDS means the session restarted its counter (a resume or a
	 * fork), so the new value is taken whole rather than clamped to zero.
	 *
	 * Codex writes `token_count` again with an unchanged `total_token_usage` when
	 * only its rate limits change. That repeat still carries the previous turn's
	 * `last_token_usage`, so it is skipped rather than counted a second time.
	 */
	addTokenCountEvent(info: CodexTokenCountInfo | null | undefined): void {
		if (!info) return;

		const total = info.total_token_usage;
		const previous = this.previousTotal;
		if (total && previous && sameUsage(total, previous)) return;

		if (info.last_token_usage) {
			this.addTurn(info.last_token_usage, info.last_usage_includes_reasoning);
			if (total) this.previousTotal = total;
			return;
		}

		if (!total) return;
		const restarted = previous !== null && num(total.input_tokens) < num(previous.input_tokens);
		const base = restarted ? null : previous;

		this.input += num(total.input_tokens) - num(base?.input_tokens);
		this.output += codexOutputTokens(total) - (base ? codexOutputTokens(base) : 0);
		this.cached += num(total.cached_input_tokens) - num(base?.cached_input_tokens);
		this.sawAny = true;
		this.previousTotal = total;
	}

	/** Total input tokens, cached ones included (Codex counts them inside input). */
	get inputTokens(): number {
		return this.input;
	}

	/** Total output tokens. Codex already counts reasoning tokens inside them. */
	get outputTokens(): number {
		return this.output;
	}

	/** Cached input tokens - a SUBSET of {@link inputTokens}, not an addition. */
	get cachedTokens(): number {
		return this.cached;
	}

	/** True when no usage event contributed anything. */
	get isEmpty(): boolean {
		return !this.sawAny || (this.input === 0 && this.output === 0 && this.cached === 0);
	}
}
