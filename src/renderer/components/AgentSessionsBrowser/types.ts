import type { UseAgentSessionManagementReturn } from '../../hooks/agent/useAgentSessionManagement';
import type { Theme, Session } from '../../types';

export type SearchMode = 'title' | 'user' | 'assistant' | 'all';

export interface SearchResult {
	sessionId: string;
	matchType: 'title' | 'user' | 'assistant';
	matchPreview: string;
	matchCount: number;
}

export interface AggregateStats {
	totalSessions: number;
	totalMessages: number;
	totalCost?: number;
	costEstimated?: boolean;
	costPartial?: boolean;
	totalSize: number;
	/** Every billed token: input, output, cache reads and cache writes. */
	totalTokens: number;
	/** `totalTokens` by kind, when the source knows it (hover breakdown). */
	tokenSplit?: {
		inputTokens: number;
		outputTokens: number;
		cacheReadTokens: number;
		cacheCreationTokens: number;
	};
	oldestSession: Date | null;
	isComplete: boolean;
}

export interface AgentSessionsBrowserProps {
	theme: Theme;
	activeSession: Session | undefined;
	activeAgentSessionId: string | null;
	onClose: () => void;
	onResumeSession: UseAgentSessionManagementReturn['handleResumeSession'];
	onNewSession: () => void;
	onUpdateTab?: (
		agentSessionId: string,
		updates: { name?: string | null; starred?: boolean }
	) => void;
}
