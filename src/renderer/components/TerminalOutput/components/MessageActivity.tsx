import { processingPreview } from '../../../../shared/messageInspection';
import { useMemo, useRef } from 'react';
import { useLiveBlockEnter } from '../../../hooks/ui/useLiveBlockEnter';
import type { AgentRun, MessageRunActivity } from '../../../../shared/agent-run';
import { formatTokensCompact } from '../../../../shared/formatters';
import { formatTurnDuration } from '../../../../shared/duration';

const titles: Record<MessageRunActivity['kind'], string> = {
	reply: 'Agent response',
	continuation: 'Agent response after consultation',
	synopsis: 'History synopsis',
	'tab-naming': 'Automatic tab name',
	consult: 'Agent consultation',
};

function describeInput(metadata?: AgentRun['metadata']): string[] {
	const promptCharacters = metadata?.promptCharacters;
	const userCharacters = metadata?.userTextCharacters;
	const systemCharacters = metadata?.systemPromptCharacters;
	const description: string[] = [];

	if (typeof promptCharacters === 'number') {
		description.push(`${promptCharacters.toLocaleString()} prompt characters`);
		if (typeof userCharacters === 'number' && promptCharacters > userCharacters) {
			description.push(
				`${(promptCharacters - userCharacters).toLocaleString()} added to the message`
			);
		}
	}
	if (typeof systemCharacters === 'number' && systemCharacters > 0) {
		const delivery = metadata?.systemPromptDelivery === 'embedded' ? 'in the message' : 'separate';
		description.push(
			`${systemCharacters.toLocaleString()} Maestro instruction characters (${delivery})`
		);
	} else if (metadata?.systemPromptDelivery === 'session-history') {
		description.push('Maestro instructions carried in session history');
	}
	const additions = metadata?.additions;
	if (additions && typeof additions === 'object') {
		for (const [label, count] of Object.entries(additions)) {
			if (
				[
					'Nudge',
					'Image-only instructions',
					'New session message',
					'Read-only instructions',
					'Transferred context',
					'Consultation instructions',
				].includes(label) &&
				typeof count === 'number'
			)
				description.push(`${label} (${count.toLocaleString()} chars)`);
		}
	}
	return description;
}

function describeUsage(run: AgentRun): string[] {
	const { inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens } = run.usage ?? {};
	const usage: string[] = [];
	if (typeof inputTokens === 'number') {
		const inputLabel = run.provider === 'claude-code' ? 'uncached input' : 'reported input';
		usage.push(`${formatTokensCompact(inputTokens)} ${inputLabel}`);
	}
	if (typeof cacheReadTokens === 'number' && cacheReadTokens > 0) {
		usage.push(
			`${formatTokensCompact(cacheReadTokens)} cache read${run.provider === 'codex' ? ' (included in input)' : ''}`
		);
	}
	if (typeof cacheCreationTokens === 'number' && cacheCreationTokens > 0) {
		usage.push(`${formatTokensCompact(cacheCreationTokens)} cache write`);
	}
	if (typeof outputTokens === 'number') {
		usage.push(`${formatTokensCompact(outputTokens)} output`);
	}
	return usage;
}

export function MessageActivity({ runs, text }: { runs: AgentRun[]; text: string }) {
	const runsRef = useRef<HTMLUListElement>(null);
	const runIds = useMemo(() => runs.map((run) => run.id), [runs]);
	useLiveBlockEnter(runsRef, 'message-activity', runIds);
	const running = runs.filter((run) => run.status === 'running').length;
	const problems = runs.filter((run) => run.status === 'failed').length;

	return (
		<details className="mt-2 min-w-0 text-xs [overflow-wrap:anywhere]">
			<summary className="w-fit cursor-pointer opacity-75 hover:opacity-100">
				Activity ({runs.length}){running > 0 ? ` · ${running} running` : ''}
				{problems > 0 ? ` · ${problems} with errors` : ''}
			</summary>
			<p className="mt-1">
				O texto acima é o registro do chat. Contexto automático oculto. A atividade descreve o
				processamento, sem reproduzir o envio integral.
			</p>
			<ul ref={runsRef} className="mt-1 grid grid-cols-1 gap-2 border-l border-current/20 pl-3">
				{runs.map((run) => {
					const kind = run.metadata?.activityKind as MessageRunActivity['kind'] | undefined;
					const usage = describeUsage(run);
					const input = describeInput(run.metadata);
					const duration = run.metadata?.durationMs;
					const preview = processingPreview(text, run.metadata);
					return (
						<li key={run.id} data-live-block-id={run.id}>
							<div className="font-medium">
								{(kind && titles[kind]) || 'Agent run'}
								{run.agentName ? ` · ${run.agentName}` : ''} · {run.provider}
								{run.model ? ` · ${run.model}` : ''} · {run.status.replace(/_/g, ' ')}
								{typeof duration === 'number' ? ` · ${formatTurnDuration(duration)}` : ''}
							</div>
							{preview ? (
								<div className="mt-1 whitespace-pre-wrap">
									<strong>Prévia reconstruída do processamento</strong>
									<div>{preview}</div>
								</div>
							) : (
								kind === 'reply' && <div>Trecho processado indisponível</div>
							)}
							{input.length > 0 && <div className="opacity-75">{input.join(' · ')}</div>}
							{usage.length > 0 ? (
								<div className="opacity-75">{usage.join(' · ')}</div>
							) : run.status !== 'running' ? (
								<div className="opacity-75">Provider usage unavailable</div>
							) : null}
						</li>
					);
				})}
			</ul>
		</details>
	);
}
