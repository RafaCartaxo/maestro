import type { Theme } from '../../types';

interface ContextUsageRingProps {
	theme: Theme;
	usage?: number;
	color: string;
	approximate?: boolean;
	lastMeasured?: boolean;
	metric?: string;
}

export function ContextUsageRing({
	theme,
	usage,
	color,
	approximate,
	lastMeasured,
	metric = 'Context',
}: ContextUsageRingProps) {
	const available = usage !== undefined && Number.isFinite(usage);
	const progress = available ? Math.max(0, Math.min(100, usage)) : 0;
	const percent = available ? Math.round(Math.max(0, usage)) : 0;
	const label = available
		? `${approximate ? 'Approximately ' : ''}${percent}% ${metric.toLowerCase()} used${lastMeasured ? ' (last measured)' : ''}`
		: `${metric} usage unavailable`;
	return (
		<span
			className="relative inline-grid size-8 shrink-0 place-items-center whitespace-nowrap font-mono text-[9px] font-medium tabular-nums"
			style={{ color: available ? theme.colors.textMain : theme.colors.textDim }}
			role="img"
			aria-label={label}
			title={label}
		>
			<svg
				className="pointer-events-none absolute inset-0 size-full"
				viewBox="0 0 32 32"
				aria-hidden="true"
			>
				<circle cx="16" cy="16" r="14.5" fill="none" stroke={theme.colors.border} strokeWidth="2" />
				{progress > 0 && (
					<circle
						cx="16"
						cy="16"
						r="14.5"
						fill="none"
						pathLength="100"
						stroke={color}
						strokeWidth="2"
						strokeDasharray={`${progress} 100`}
						strokeLinecap="round"
						transform="rotate(-90 16 16)"
					/>
				)}
			</svg>
			{available ? `${percent}%` : '—'}
		</span>
	);
}
