/**
 * Builds Context Timeline points from live usage, replayed captures, and
 * occupancy-only Codex rollout samples. Turn accounting stays on the original
 * usage event; context occupancy comes from the provider's measurement.
 */

import type { Session, ToolType } from '../../../types';
import type { UsageStats } from '../../../../shared/types';
import type { ParsedSessionId } from '../../../utils/sessionIdParser';
import { calculateContextTokens } from '../../../utils/contextUsage';
import { getContextWindowForAgent } from '../../../../shared/agentConstants';
import {
	ensureConfiguredContextWindowCached,
	getCachedConfiguredContextWindow,
} from '../../../utils/contextWindowResolver';
import { resolveContextWindow } from '../../../utils/contextWindowPrecedence';
import { useAgentStore } from '../../../stores/agentStore';
import type { ContextTimelinePointInput } from '../../../stores/contextTimelineStore';

/** Token fields the gauge and the point both measure occupancy from. */
export interface OccupancyStats {
	inputTokens?: number;
	outputTokens?: number;
	cacheReadInputTokens?: number;
	cacheCreationInputTokens?: number;
	contextWindow?: number;
}

export interface ContextTimelinePointBuild {
	/** The context window the point (and the gauge) divides by. 0 when unknown. */
	resolvedWindow: number;
	/** Absolute occupancy source for this turn (snapshot when the provider sent one). */
	occupancyStats: OccupancyStats | null;
	/** SSH remote UUID for capability-snapshot lookups; undefined when local. */
	sessionRemoteId: string | undefined;
	/** True for a window-only correction replay (no per-turn side effects). */
	isContextWindowCorrection: boolean;
	/** The point to append, or null when one of the four skip guards fired. */
	point: ContextTimelinePointInput | null;
}

/**
 * Per-session SSH config wins over the legacy session-wide field; the remote
 * UUID is what makes the snapshot lookup hit the `agentId:remoteId` key instead
 * of falling back to local.
 */
export function resolveUsageSessionRemoteId(session: Session): string | undefined {
	return session.sessionSshRemoteConfig?.enabled
		? (session.sessionSshRemoteConfig.remoteId ?? undefined)
		: session.sshRemoteId;
}

/** Validate a single-call snapshot before presenting it as context occupancy. */
export function measureCallContext(
	snapshot: UsageStats['absoluteUsage'],
	agent: 'codex' | 'claude-code',
	window: number
): { tokens: number; percentage: number } | null {
	if (!snapshot || !Number.isFinite(window) || window <= 0) return null;
	const partitions =
		agent === 'codex'
			? [snapshot.inputTokens, snapshot.outputTokens]
			: [snapshot.inputTokens, snapshot.cacheReadInputTokens, snapshot.cacheCreationInputTokens];
	if (!partitions.every((tokens) => Number.isFinite(tokens) && tokens >= 0)) return null;
	if (agent === 'codex' && (!snapshot.lastCall || snapshot.inputTokens === 0)) return null;
	const tokens = calculateContextTokens(snapshot, agent);
	if (!Number.isFinite(tokens) || tokens <= 0) return null;
	return { tokens, percentage: Math.round((tokens / window) * 100) };
}

export function buildContextTimelinePoint(
	parsed: ParsedSessionId,
	usageStats: UsageStats,
	session: Session,
	contextOnly = false
): ContextTimelinePointBuild {
	const agentToolType = session.toolType as ToolType | undefined;
	const sessionRemoteId = resolveUsageSessionRemoteId(session);

	const isCodex = agentToolType === 'codex';
	const isClaude = agentToolType === 'claude-code';
	const snapshot = usageStats.absoluteUsage;
	const occupancyStats: OccupancyStats | null =
		(isCodex && !snapshot?.lastCall) || (isClaude && !snapshot) ? null : (snapshot ?? usageStats);

	ensureConfiguredContextWindowCached(session);
	const window = resolveContextWindow({
		customModel: session.customModel,
		customContextWindow: session.customContextWindow,
		contextWindowSource: session.contextWindowSource,
		reportedWindow: usageStats.contextWindow,
		reportedResolved: usageStats.contextWindowResolved,
		configuredWindow: getCachedConfiguredContextWindow(session),
	});
	const resolvedWindow =
		window.window ||
		(agentToolType && agentToolType !== 'terminal'
			? getContextWindowForAgent(
					agentToolType,
					useAgentStore.getState().getCapabilitySnapshot(agentToolType, sessionRemoteId)
				)
			: 0);

	// A context-window correction (omp's catalog primed after the first turn's
	// fallback usage already emitted) replays an already-counted turn purely to
	// fix the window. The batched updater applies it as window-only, but the
	// per-turn side effects (timeline point, cycle tokens) would still
	// double-count, so they are skipped for corrections.
	const isContextWindowCorrection = usageStats.contextWindowCorrectionOnly === true;

	// Three kinds of events are deliberately NOT recorded (see the guards below):
	//  1. Synthetic runs (synopsis / Auto Run batch) map to the parent
	//     baseSessionId but consume a SEPARATE process context - recording them
	//     would pollute the visible agent's timeline with hidden work. The
	//     visible usage gauge already ignores them (it keys off actualSessionId),
	//     so the timeline matches it by only recording interactive runs.
	//  2. Output-only deltas (Copilot streams these between context snapshots:
	//     outputTokens only, zero input/cache). Recording one would dip the
	//     timeline to just the latest output tokens. Mirror the
	//     snapshot-preserving guard in useBatchedSessionUpdates.
	const isInteractiveRun =
		parsed.type === 'ai-tab' || parsed.type === 'legacy-ai' || parsed.type === 'regular';
	// Codex output-only turns still have token activity worth recording.

	const isOutputOnlyDelta =
		!isCodex &&
		!isClaude &&
		!snapshot &&
		usageStats.inputTokens === 0 &&
		(usageStats.cacheReadInputTokens || 0) === 0 &&
		(usageStats.cacheCreationInputTokens || 0) === 0 &&
		usageStats.outputTokens > 0;
	// Skip accounting repeats without activity. A timestamped token_count can
	// still be a distinct context sample even when its usage deltas are zero.
	const hasNoTurnActivity =
		usageStats.inputTokens === 0 &&
		(usageStats.cacheReadInputTokens || 0) === 0 &&
		(usageStats.cacheCreationInputTokens || 0) === 0 &&
		usageStats.outputTokens === 0 &&
		(usageStats.reasoningTokens || 0) === 0;

	const recordPoint =
		isInteractiveRun &&
		!isOutputOnlyDelta &&
		(!hasNoTurnActivity || contextOnly || (isCodex && !!snapshot?.sampleTimestamp)) &&
		!isContextWindowCorrection;

	if (!recordPoint) {
		return {
			resolvedWindow,
			occupancyStats,
			sessionRemoteId,
			isContextWindowCorrection,
			point: null,
		};
	}

	const contextTokens = occupancyStats ? calculateContextTokens(occupancyStats, agentToolType) : 0;
	const measurement =
		isCodex || isClaude ? measureCallContext(snapshot, agentToolType, resolvedWindow) : null;
	const pointPercentage =
		isCodex || isClaude
			? (measurement?.percentage ?? null)
			: Number.isFinite(contextTokens) &&
				  contextTokens >= 0 &&
				  Number.isFinite(resolvedWindow) &&
				  resolvedWindow > 0 &&
				  (contextTokens <= resolvedWindow || snapshot?.lastCall === true)
				? Math.round((contextTokens / resolvedWindow) * 100)
				: null;

	return {
		resolvedWindow,
		occupancyStats,
		sessionRemoteId,
		isContextWindowCorrection,
		point: {
			...(contextOnly ? { contextOnly: true } : {}),
			sampleTimestamp: pointPercentage !== null ? snapshot?.sampleTimestamp : undefined,
			windowSource: window.source,
			captureTimestamp: usageStats.captureTimestamp,
			tabId: parsed.tabId,
			inputTokens: usageStats.inputTokens,
			outputTokens: usageStats.outputTokens,
			cacheReadInputTokens: usageStats.cacheReadInputTokens || 0,
			cacheCreationInputTokens: usageStats.cacheCreationInputTokens || 0,
			reasoningTokens: usageStats.reasoningTokens || 0,
			totalCostUsd: usageStats.totalCostUsd || 0,
			contextTokens: pointPercentage !== null ? (measurement?.tokens ?? contextTokens) : 0,
			contextWindow: resolvedWindow,
			percentage: pointPercentage,
			// Stamped by main's capture log; the exact dedup key between a live
			// append and the same event arriving again through hydration.
			seq: usageStats.captureSeq,
		},
	};
}
