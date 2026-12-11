import { useCallback, useLayoutEffect, useRef } from 'react';
import type { AgentSession } from '../../../hooks/agent/useSessionViewer';
import { buildUsageStats } from '../utils/buildUsageStats';
import type { AgentSessionsBrowserProps } from '../types';

interface UseAgentSessionsResumeArgs {
	viewingSession: AgentSession | null;
	ownerAgentId?: string;
	starredSessions: Set<string>;
	onResumeSession: AgentSessionsBrowserProps['onResumeSession'];
	onClose: () => void;
}

export function useAgentSessionsResume({
	viewingSession,
	ownerAgentId,
	starredSessions,
	onResumeSession,
	onClose,
}: UseAgentSessionsResumeArgs) {
	const mounted = useRef(false);
	const pending = useRef(false);
	useLayoutEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);

	const resume = useCallback(
		async (session: AgentSession) => {
			if (!ownerAgentId || pending.current) return;
			pending.current = true;
			try {
				const opened = await onResumeSession(
					session.sessionId,
					undefined,
					session.sessionName,
					starredSessions.has(session.sessionId),
					buildUsageStats(session),
					undefined,
					{ targetSessionId: ownerAgentId }
				);
				if (opened && mounted.current) onClose();
			} finally {
				pending.current = false;
			}
		},
		[ownerAgentId, starredSessions, onResumeSession, onClose]
	);

	const handleResume = useCallback(() => {
		if (viewingSession) void resume(viewingSession);
	}, [viewingSession, resume]);

	const handleQuickResume = useCallback(
		(session: AgentSession, event: React.MouseEvent) => {
			event.stopPropagation();
			void resume(session);
		},
		[resume]
	);

	return { handleResume, handleQuickResume };
}
