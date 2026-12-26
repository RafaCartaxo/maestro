import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, RefreshCw } from 'lucide-react';
import { useClickOutside } from '../../../hooks/ui';
import { elevatedSurfaceStyle } from '../../../utils/elevatedSurface';
import { getContextColor } from '../../../utils/theme';
import { ContextUsageRing } from '../../ui/ContextUsageRing';
import { GhostIconButton } from '../../ui/GhostIconButton';
import { formatFutureTime, formatRelativeTime, formatNumber } from '../../../../shared/formatters';
import { useProviderProfiles } from '../../../hooks/stats/useProviderProfiles';
import {
	useClaudeUsageStore,
	useResolvedClaudeConfigDirKey,
} from '../../../stores/claudeUsageStore';
import { useCodexUsageStore } from '../../../stores/codexUsageStore';
import { useSettingsStore } from '../../../stores/settingsStore';
import type { Session, Theme, UsageStats } from '../../../types';

type Provider = 'claude-code' | 'codex';
const CACHE_READ_MS = 30_000;
const STALE_MS = 15 * 60_000;

/** Compact, collapsible view of the active tab's context and its account's quota. */
export function UsageBar({
	session,
	theme,
	contextUsage,
	lastMeasured,
	contextTokens,
	contextWindow,
	yellowThreshold,
	redThreshold,
	stats,
	onTimeline,
	cost,
	costTitle,
}: {
	session: Session;
	theme: Theme;
	contextUsage: number;
	lastMeasured?: boolean;
	contextTokens: number;
	contextWindow: number;
	yellowThreshold: number;
	redThreshold: number;
	stats?: UsageStats;
	onTimeline: (anchor: HTMLElement) => void;
	/** Formatted conversation cost. The header pill gives way first on a narrow window. */
	cost?: string;
	costTitle?: string;
}) {
	const id = useId();
	const [expanded, setExpanded] = useState(false);
	const root = useRef<HTMLDivElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	useClickOutside(root, () => setExpanded(false), expanded);
	const sessions = useMemo(() => [session], [session]);
	const profiles = useProviderProfiles(sessions);
	const profile = profiles.profiles[0];
	const claudeKey = useResolvedClaudeConfigDirKey(session);
	const claude = useClaudeUsageStore((s) => s.snapshots);
	const codex = useCodexUsageStore((s) => s.snapshots);
	const usageEnabled = useSettingsStore((s) => s.encoreFeatures.usageStats);
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	const [now, setNow] = useState(Date.now);
	const provider: Provider | undefined =
		session.toolType === 'claude-code' || session.toolType === 'codex'
			? session.toolType
			: undefined;
	const eligible =
		!!provider &&
		usageEnabled &&
		profiles.ready &&
		!!profile?.accountKey &&
		!profile.credential &&
		!session.sessionSshRemoteConfig?.enabled;
	const accountKey = eligible
		? provider === 'claude-code'
			? claudeKey
			: profile?.accountKey
		: undefined;
	const claudeSnapshot = provider === 'claude-code' && accountKey ? claude[accountKey] : undefined;
	const codexSnapshot = provider === 'codex' && accountKey ? codex[accountKey] : undefined;
	const snapshot = provider === 'claude-code' ? claudeSnapshot : codexSnapshot;
	const currentAccount = useRef('');
	currentAccount.current = `${provider}:${accountKey}`;
	const authenticated =
		!!snapshot &&
		(provider === 'claude-code'
			? claudeSnapshot?.authState !== 'unauthenticated'
			: codexSnapshot?.authState === 'authenticated');
	const fiveHours = authenticated
		? provider === 'claude-code'
			? claudeSnapshot?.session
			: codexSnapshot?.session
		: undefined;
	const week = authenticated
		? provider === 'claude-code'
			? claudeSnapshot?.weekAllModels
			: codexSnapshot?.weekly
		: undefined;
	const sampledAt = snapshot?.sampledAt && Date.parse(snapshot.sampledAt);
	const modelWeek = authenticated ? claudeSnapshot?.weekSonnetOnly : undefined;
	const resetPassed = [fiveHours?.resetsAt, week?.resetsAt, modelWeek?.resetsAt].some((date) => {
		const timestamp = date ? Date.parse(date) : NaN;
		return Number.isFinite(timestamp) && timestamp <= now;
	});
	const stale =
		!sampledAt || !Number.isFinite(sampledAt) || now - sampledAt > STALE_MS || resetPassed;

	useEffect(() => {
		if (!provider || !accountKey) return;
		const read = () =>
			void (provider === 'claude-code'
				? useClaudeUsageStore.getState().refresh()
				: useCodexUsageStore.getState().refresh());
		read();
		const reader = setInterval(() => {
			setNow(Date.now());
			read();
		}, CACHE_READ_MS);
		return () => clearInterval(reader);
	}, [provider, accountKey]);

	const refresh = useCallback(async () => {
		if (!provider || !accountKey || busy) return;
		const account = `${provider}:${accountKey}`;
		const previous = sampledAt || 0;
		setBusy(true);
		setFailed(false);
		await (provider === 'claude-code'
			? useClaudeUsageStore.getState().sample()
			: useCodexUsageStore.getState().sample());
		if (currentAccount.current !== account) return;
		const updated =
			provider === 'claude-code'
				? useClaudeUsageStore.getState().snapshots[accountKey]
				: useCodexUsageStore.getState().snapshots[accountKey];
		const updatedAt = updated?.sampledAt ? Date.parse(updated.sampledAt) : NaN;
		setFailed(!Number.isFinite(updatedAt) || updatedAt <= previous);
		setNow(Date.now());
		setBusy(false);
	}, [provider, accountKey, busy, sampledAt]);
	useEffect(() => {
		setBusy(false);
		setFailed(false);
	}, [provider, accountKey]);

	const sessionLabel =
		provider === 'claude-code' || codexSnapshot?.session?.windowSeconds === 18000
			? '5h'
			: 'Session';
	const windows = [
		{ label: sessionLabel, reading: fiveHours },
		{ label: 'Week', reading: week },
		{ label: modelWeek?.label ?? 'Model week', reading: modelWeek },
	].flatMap(({ label, reading }) =>
		reading && Number.isFinite(reading.percent) && reading.percent >= 0
			? [{ label, ...reading }]
			: []
	);
	const knownContext = contextTokens > 0 && contextWindow > 0;
	const contextColor = getContextColor(contextUsage, theme, yellowThreshold, redThreshold);
	const tokenFields = stats
		? [
				{ label: 'Input', count: stats.inputTokens },
				{ label: 'Output', count: stats.outputTokens },
				{ label: 'Cache read', count: stats.cacheReadInputTokens },
				{ label: 'Cache write', count: stats.cacheCreationInputTokens },
			].filter(({ count }) => count > 0)
		: [];
	const headlineWindows = [
		{ label: sessionLabel, reading: fiveHours },
		{ label: 'Week', reading: week },
	];

	return (
		<div
			ref={root}
			className="header-usage shrink-0 text-xs leading-4"
			onKeyDown={(event) => {
				if (event.key === 'Escape' && expanded) {
					event.stopPropagation();
					setExpanded(false);
					trigger.current?.focus();
				}
			}}
			style={{ borderColor: theme.colors.border, color: theme.colors.textDim }}
		>
			<div className="flex items-center gap-0.5">
				<button
					type="button"
					ref={trigger}
					data-testid="header-context-widget"
					className="flex min-h-8 items-center gap-1 rounded px-1 py-0.5 hover:bg-white/5 focus-visible:outline sm:gap-2"
					onClick={() => setExpanded((open) => !open)}
					aria-expanded={expanded}
					aria-controls={id}
				>
					<span className="inline-flex items-center gap-1">
						<ContextUsageRing
							theme={theme}
							usage={knownContext ? contextUsage : undefined}
							lastMeasured={lastMeasured}
							color={contextColor}
							approximate={provider === 'codex'}
						/>
						<span className="usage-label">Context</span>
					</span>
					{headlineWindows.map(({ label, reading }) => (
						<span key={label} className="usage-quota inline-flex items-center gap-1">
							<ContextUsageRing
								theme={theme}
								usage={
									reading && Number.isFinite(reading.percent) && reading.percent >= 0
										? reading.percent
										: undefined
								}
								metric={`${label} quota`}
								lastMeasured={stale}
								color={
									reading ? getContextColor(reading.percent, theme, 75, 90) : theme.colors.textDim
								}
							/>
							<span className="usage-label">{label}</span>
						</span>
					))}
					<ChevronDown size={13} aria-hidden="true" className={expanded ? 'rotate-180' : ''} />
				</button>
				<GhostIconButton
					onClick={() => void refresh()}
					disabled={!accountKey || busy}
					ariaLabel="Refresh account usage"
					title={
						busy
							? 'Refreshing account usage'
							: failed
								? 'Quota refresh failed · retry'
								: 'Refresh account usage'
					}
					color={failed ? theme.colors.warning : theme.colors.textMain}
					padding="p-1.5"
					className="usage-refresh shrink-0"
				>
					<RefreshCw
						size={15}
						className={busy ? 'motion-safe:animate-spin' : ''}
						aria-hidden="true"
					/>
				</GhostIconButton>
			</div>
			<div
				id={id}
				hidden={!expanded}
				className="absolute right-2 top-full z-50 mt-1 w-[min(30rem,calc(100%-1rem))] max-h-[65dvh] overflow-y-auto scrollbar-thin [overflow-wrap:anywhere] rounded-md border shadow-lg"
				style={elevatedSurfaceStyle(theme)}
			>
				<div
					className="flex flex-wrap gap-x-4 gap-y-2 px-3 py-2"
					style={{ borderColor: theme.colors.border }}
				>
					<section className="min-w-0 flex-1 basis-52" aria-label="Conversation usage">
						<div className="flex flex-wrap justify-between gap-x-2">
							<strong style={{ color: theme.colors.textMain }}>Conversation</strong>
							{knownContext && (
								<span className="tabular-nums">
									<strong style={{ color: contextColor }}>{formatNumber(contextTokens)}</strong>
									{' / '}
									{formatNumber(contextWindow)} tokens
								</span>
							)}
						</div>{' '}
						<button
							type="button"
							className="my-1 rounded text-xs underline underline-offset-2 focus-visible:outline"
							onClick={() => {
								if (trigger.current) onTimeline(trigger.current);
								setExpanded(false);
							}}
						>
							Context timeline
						</button>
						<dl className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
							{cost && (
								<div className="flex gap-1" title={costTitle}>
									<dt>Cost</dt>
									<dd className="tabular-nums" style={{ color: theme.colors.textMain }}>
										{cost}
									</dd>
								</div>
							)}
							{tokenFields.map(({ label, count }) => (
								<div key={label} className="flex gap-1">
									<dt>{label}</dt>
									<dd className="tabular-nums" style={{ color: theme.colors.textMain }}>
										{formatNumber(count)}
									</dd>
								</div>
							))}
						</dl>
						{!knownContext && !tokenFields.length && <span>Waiting for usage data</span>}
					</section>
					<section className="min-w-0 flex-1 basis-52" aria-label="Account quota">
						<div className="flex items-center justify-between gap-2">
							<strong style={{ color: theme.colors.textMain }}>
								Account quota · {provider === 'claude-code' ? 'Claude' : 'Codex'}
							</strong>
							<button
								type="button"
								onClick={() => void refresh()}
								disabled={!accountKey || busy}
								className="usage-refresh-inline items-center gap-1 rounded border px-2 py-1 disabled:opacity-60"
								style={{ borderColor: theme.colors.border, color: theme.colors.textMain }}
							>
								<RefreshCw
									size={13}
									className={busy ? 'motion-safe:animate-spin' : ''}
									aria-hidden="true"
								/>
								Update quota
							</button>
						</div>
						{profile && (profile.accountKey || profile.credential) && (
							<dl className="mt-1 flex gap-2">
								<dt>Profile</dt>
								<dd title={profile.accountKey ?? profile.label}>{profile.shortLabel}</dd>
							</dl>
						)}
						<dl className="mt-1 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-baseline gap-x-2 gap-y-0.5">
							{windows.map(({ label, percent, resetsAt }) => (
								<div className="contents" key={label}>
									<dt>{label}</dt>
									<dd
										className="tabular-nums"
										style={{
											color: stale ? theme.colors.textDim : getContextColor(percent, theme, 75, 90),
										}}
									>
										{Math.round(percent)}%
									</dd>
									<dd className="text-right">
										{resetsAt && Number.isFinite(Date.parse(resetsAt))
											? formatFutureTime(resetsAt)
											: '—'}
									</dd>
								</div>
							))}
						</dl>
						<div
							className="mt-1"
							role="status"
							style={{
								color: failed || (stale && windows.length) ? theme.colors.warning : undefined,
							}}
						>
							{busy
								? 'Refreshing…'
								: failed
									? 'Refresh failed'
									: authenticated && sampledAt && windows.length
										? `Read ${formatRelativeTime(sampledAt)}${stale ? ' · stale' : ''}`
										: 'No account quota available'}
						</div>
					</section>
				</div>
			</div>
		</div>
	);
}
