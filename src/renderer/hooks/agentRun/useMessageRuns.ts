import { useEffect, useMemo, useState } from 'react';
import type { AgentRun } from '../../../shared/agent-run';
import { agentRunService } from '../../services/agentRun';
import { logger } from '../../utils/logger';

/** Read the existing run ledger once per tab and merge lifecycle pushes as they land. */
export function useMessageRuns(tabId?: string): ReadonlyMap<string, AgentRun[]> {
	const [runs, setRuns] = useState<AgentRun[]>([]);

	useEffect(() => {
		setRuns([]);
		if (!tabId || typeof window.maestro?.agentRun?.list !== 'function') return;

		let disposed = false;
		const unsubscribe = window.maestro.agentRun.onUpdated?.((run) => {
			if (run.tabId !== tabId || typeof run.metadata?.messageId !== 'string') return;
			setRuns((current) => [...current.filter((entry) => entry.id !== run.id), run]);
		});

		void agentRunService.list({ tabId }).then(
			(snapshot) => {
				if (disposed || snapshot.length === 0) return;
				setRuns((current) => {
					const liveIds = new Set(current.map((run) => run.id));
					return [...snapshot.filter((run) => !liveIds.has(run.id)), ...current];
				});
			},
			(error) => {
				if (!disposed) logger.warn('Could not load message activity', undefined, error);
			}
		);

		return () => {
			disposed = true;
			unsubscribe?.();
		};
	}, [tabId]);

	return useMemo(() => {
		const byMessage = new Map<string, AgentRun[]>();
		for (const run of [...runs].sort((a, b) => a.createdAt - b.createdAt)) {
			const messageId = run.metadata?.messageId;
			if (run.tabId !== tabId || typeof messageId !== 'string') continue;
			const entries = byMessage.get(messageId) ?? [];
			entries.push(run);
			byMessage.set(messageId, entries);
		}
		return byMessage;
	}, [runs, tabId]);
}
