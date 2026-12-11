import { useState, useEffect, useMemo, useRef } from 'react';
import { calculateContextDisplay, resolveGaugeTokenStats } from '../../utils/contextUsage';
import { resolveConfiguredContextWindow } from '../../utils/contextWindowResolver';
import { resolveContextWindow } from '../../utils/contextWindowPrecedence';
import { measureCallContext } from '../agent/internal/contextTimelinePoint';
import {
	appendCodexContextReading,
	appendTranscriptContextReading,
	hydrateContextTimeline,
} from '../../services/contextTimelineHydration';
import {
	latestTabContext,
	selectPoints,
	useContextTimelineStore,
} from '../../stores/contextTimelineStore';
import type { Session, AITab } from '../../types';

/**
 * Loads and computes context window metrics for the active tab.
 *
 * Resolves the configured context window from session override or agent settings,
 * then calculates token usage and usage percentage.
 */
export function useContextWindow(activeSession: Session | null, activeTab: AITab | null) {
	const [configuredContextWindow, setConfiguredContextWindow] = useState(0);

	const provider = activeSession?.toolType;
	const sessionId =
		activeSession?.sessionSshRemoteConfig?.enabled || activeSession?.sshRemoteId
			? undefined
			: activeTab?.agentSessionId;
	const ownerId = activeSession?.id;
	const projectPath = activeSession?.projectRoot || activeSession?.cwd;
	const busy = activeTab?.state === 'busy';
	const tabId = activeTab?.id;
	const usesCallSamples = provider === 'codex' || provider === 'claude-code';
	const points = useContextTimelineStore(selectPoints(usesCallSamples ? ownerId : undefined));
	const { latest, measured } = useMemo(() => latestTabContext(points, tabId), [points, tabId]);
	const sessionRef = useRef(activeSession);
	sessionRef.current = activeSession;
	const tabRef = useRef(activeTab);
	tabRef.current = activeTab;

	useEffect(() => {
		if (usesCallSamples && ownerId && sessionRef.current) {
			void hydrateContextTimeline(ownerId, sessionRef.current);
		}
	}, [ownerId, usesCallSamples]);

	const [codexCost, setCodexCost] = useState<{ id: string; usd?: number; partial?: boolean }>();
	const [observedModel, setObservedModel] = useState<{ id: string; model: string }>();
	useEffect(() => {
		const api = window.maestro.contextTimeline;
		if (!api || !ownerId || !sessionId || (provider !== 'codex' && provider !== 'claude-code'))
			return;
		let stopped = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const poll = async () => {
			try {
				const reading =
					provider === 'codex' ? await api.getCodexUsage?.(ownerId, sessionId) : undefined;
				const claudeReading =
					provider === 'claude-code' &&
					projectPath &&
					!latestTabContext(selectPoints(ownerId)(useContextTimelineStore.getState()), tabId)
						.measured
						? await api.getClaudeContext?.(projectPath, sessionId)
						: undefined;
				const model =
					provider === 'codex'
						? reading?.model
						: (claudeReading?.model ??
							(projectPath && !api.getClaudeContext
								? await api.getClaudeModel?.(projectPath, sessionId)
								: undefined));
				if (!stopped) {
					if (reading && provider === 'codex') {
						setCodexCost((previous) =>
							previous?.id === sessionId &&
							previous.usd === reading.estimatedCostUsd &&
							previous.partial === reading.estimatePartial
								? previous
								: { id: sessionId, usd: reading.estimatedCostUsd, partial: reading.estimatePartial }
						);
					}
					if (model)
						setObservedModel((previous) =>
							previous?.id === sessionId && previous.model === model
								? previous
								: { id: sessionId, model }
						);
					const session = sessionRef.current;
					const tab = tabRef.current;
					if (
						tabId &&
						session?.id === ownerId &&
						tab?.id === tabId &&
						tab.agentSessionId === sessionId
					) {
						appendCodexContextReading(session, tabId, reading);
						if (
							claudeReading?.sample &&
							!latestTabContext(selectPoints(ownerId)(useContextTimelineStore.getState()), tabId)
								.measured
						) {
							appendTranscriptContextReading(
								session,
								tabId,
								claudeReading.sample,
								tab.usageStats?.contextWindow ?? 0,
								tab.usageStats?.contextWindowResolved === true
							);
						}
					}
				}
			} catch {
				// Usage and model events can still arrive through the normal provider stream.
			}
			if (!stopped && busy) timer = setTimeout(poll, 2_000);
		};
		void poll();
		return () => {
			stopped = true;
			clearTimeout(timer);
		};
	}, [ownerId, provider, projectPath, sessionId, tabId, busy]);
	const liveModel = activeTab?.usageStats?.reportedModel;
	const transcriptModel = observedModel?.id === sessionId ? observedModel?.model : undefined;
	const reportedModel =
		provider === 'claude-code' ? (liveModel ?? transcriptModel) : (transcriptModel ?? liveModel);

	// Resolve the configured context window from session override or agent settings.
	useEffect(() => {
		let isActive = true;

		const loadContextWindow = async () => {
			if (!activeSession) {
				if (isActive) setConfiguredContextWindow(0);
				return;
			}

			const value = await resolveConfiguredContextWindow(activeSession);
			if (isActive) setConfiguredContextWindow(value);
		};

		loadContextWindow();
		return () => {
			isActive = false;
		};
	}, [activeSession?.toolType, activeSession?.customContextWindow, activeSession?.customModel]);

	// Resolved window AND which rank supplied it. The source is what lets the
	// Edit Agent panel say "your stored value is being overridden" without
	// re-deriving the ranking (#1370) - a second copy could disagree with this
	// one, which is the bug PR #1221 fixed.
	const resolvedContextWindow = useMemo(
		() =>
			resolveContextWindow({
				customModel: activeSession?.customModel,
				customContextWindow: activeSession?.customContextWindow,
				contextWindowSource: activeSession?.contextWindowSource,
				reportedWindow: activeTab?.usageStats?.contextWindow,
				reportedResolved: activeTab?.usageStats?.contextWindowResolved,
				configuredWindow: configuredContextWindow,
			}),
		[
			configuredContextWindow,
			activeTab?.usageStats?.contextWindow,
			activeTab?.usageStats?.contextWindowResolved,
			activeSession?.customContextWindow,
			activeSession?.contextWindowSource,
			activeSession?.customModel,
		]
	);
	const activeTabContextWindow = measured?.contextWindow ?? resolvedContextWindow.window;

	// Hold the last trustworthy result per tab so an untrustworthy frame
	// (overflow without fallback, missing window) preserves the prior good
	// values instead of displaying the capacity as if it were usage (#762).
	const lastGoodRef = useRef<{ tabId: string | null; tokens: number; percentage: number }>({
		tabId: null,
		tokens: 0,
		percentage: 0,
	});

	// Compute context tokens and percentage using the shared helper.
	// Handles accumulated multi-tool turns by falling back to session.contextUsage.
	const { tokens: activeTabContextTokens, percentage: activeTabContextUsage } = useMemo(() => {
		const currentTabId = activeTab?.id ?? null;
		// Reset last-good when switching tabs so a previous tab's reading doesn't
		// bleed into a fresh tab that hasn't reported usage yet.
		if (lastGoodRef.current.tabId !== currentTabId) {
			lastGoodRef.current = { tabId: currentTabId, tokens: 0, percentage: 0 };
		}

		if (measured?.percentage != null) {
			return { tokens: measured.contextTokens, percentage: measured.percentage };
		}

		const usage = activeTab?.usageStats;
		if (
			!usage ||
			latest ||
			(usesCallSamples && !usage.absoluteUsage) ||
			(provider === 'codex' && !usage.absoluteUsage?.lastCall)
		) {
			return { tokens: lastGoodRef.current.tokens, percentage: lastGoodRef.current.percentage };
		}

		if (provider === 'codex' || provider === 'claude-code') {
			const result = measureCallContext(usage.absoluteUsage, provider, activeTabContextWindow);
			if (result) {
				lastGoodRef.current = { tabId: currentTabId, ...result };
			}
			return { tokens: lastGoodRef.current.tokens, percentage: lastGoodRef.current.percentage };
		}

		// Measure the occupancy snapshot when the provider attached one, not the
		// turn's summed token spend (#1782).
		const result = calculateContextDisplay(
			resolveGaugeTokenStats(usage, activeSession?.toolType),
			activeTabContextWindow,
			activeSession?.toolType,
			activeSession?.contextUsage
		);

		if (result.trustworthy) {
			lastGoodRef.current = {
				tabId: currentTabId,
				tokens: result.tokens,
				percentage: result.percentage,
			};
			return { tokens: result.tokens, percentage: result.percentage };
		}

		// Untrustworthy frame: keep last known good values.
		return { tokens: lastGoodRef.current.tokens, percentage: lastGoodRef.current.percentage };
	}, [
		measured,
		latest,
		usesCallSamples,
		provider,
		tabId,
		activeSession,
		activeTab?.id,
		activeTab?.usageStats,
		activeSession?.toolType,
		activeTabContextWindow,
		activeSession?.contextUsage,
	]);

	return {
		reportedModel,
		codexCost: provider === 'codex' && codexCost?.id === sessionId ? codexCost : undefined,
		activeTabContextWindow,
		activeTabContextTokens,
		activeTabContextUsage,
		/** Which rank supplied `activeTabContextWindow` (see contextWindowPrecedence). */
		activeTabContextWindowSource: measured?.windowSource ?? resolvedContextWindow.source,
		contextSampleStale: latest?.percentage === null && measured !== undefined,
	};
}
