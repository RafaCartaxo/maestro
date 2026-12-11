import { useState, useEffect } from 'react';
import { logger } from '../../../utils/logger';
import { captureException } from '../../../utils/sentry';
import type { SearchMode, SearchResult } from '../types';

interface UseAgentSessionsSearchArgs {
	search: string;
	searchMode: SearchMode;
	projectPathForSessions: string | undefined;
	agentId: string;
	sshRemoteId: string | undefined;
	ownerAgentId?: string;
}

export function useAgentSessionsSearch({
	search,
	searchMode,
	projectPathForSessions,
	agentId,
	sshRemoteId,
	ownerAgentId,
}: UseAgentSessionsSearchArgs): {
	searchResults: SearchResult[];
	isSearching: boolean;
} {
	const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
	const [isSearching, setIsSearching] = useState(false);

	useEffect(() => {
		// Title search filters in-memory - no IPC needed
		if (searchMode === 'title' || !projectPathForSessions || !search.trim()) {
			setSearchResults([]);
			setIsSearching(false);
			return;
		}

		let stale = false;
		setSearchResults([]);
		setIsSearching(true);
		const timer = setTimeout(async () => {
			try {
				const results = await window.maestro.agentSessions.search(
					agentId,
					projectPathForSessions,
					search,
					searchMode,
					sshRemoteId,
					ownerAgentId
				);
				if (!stale) setSearchResults(results);
			} catch (error) {
				if (stale) return;
				logger.error('Search failed:', undefined, error);
				captureException(error, {
					extra: { fn: 'useAgentSessionsSearch', agentId, projectPathForSessions },
				});
				setSearchResults([]);
			} finally {
				if (!stale) setIsSearching(false);
			}
		}, 300);

		return () => {
			stale = true;
			clearTimeout(timer);
		};
	}, [search, searchMode, projectPathForSessions, agentId, sshRemoteId, ownerAgentId]);

	return { searchResults, isSearching };
}
