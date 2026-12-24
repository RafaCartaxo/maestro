import { CentralBrief } from './CentralBrief';
import { useEffect, useState } from 'react';
import type { recentDeliveryRequests } from '../../../shared/deliveryFlow';
import type { Theme } from '../../types';
import { useSessionStore } from '../../stores/sessionStore';
import { formatTime } from './dashboardHelpers';
import { Pill, ToolbarButton } from './dashboardPrimitives';

export function DeliveryRequests({
	theme,
	executions,
	onSwitch,
	revision,
}: {
	theme: Theme;
	executions: boolean;
	onSwitch: () => void;
	revision: number;
}) {
	const groups = useSessionStore((s) => s.groups);
	const active = useSessionStore(
		(s) => s.sessions.find((a) => a.id === s.activeSessionId)?.groupId
	);
	const [choice, setChoice] = useState('');
	const groupId = groups.find((g) => g.id === (choice || active))?.id;
	const [result, setResult] = useState<{
		groupId: string;
		requests?: ReturnType<typeof recentDeliveryRequests>;
	}>();
	const [selected, setSelected] = useState('');
	useEffect(() => {
		let stale = false;
		setResult(undefined);
		if (groupId) {
			window.maestro.agentRun
				.deliveries(groupId)
				.then((requests) => {
					if (!stale) setResult({ groupId, requests });
				})
				.catch(() => {
					if (!stale) setResult({ groupId });
				});
		}
		return () => {
			stale = true;
		};
	}, [groupId, revision]);
	const requests = result?.groupId === groupId ? result?.requests : undefined;
	const options = requests?.map((request) => ({
		request,
		key: JSON.stringify([
			groupId,
			request.origin.agentId,
			request.origin.tabId,
			request.origin.messageId,
		]),
	}));
	const current =
		options?.find((o) => o.key === selected) ?? (!selected ? options?.[0] : undefined);
	return (
		<main className="overflow-y-auto p-5 space-y-4 text-sm">
			<div className="flex flex-wrap gap-3">
				<select
					aria-label="Grupo"
					className="max-w-full rounded p-2"
					style={{ backgroundColor: theme.colors.bgActivity }}
					value={groupId ?? ''}
					onChange={(e) => {
						setChoice(e.target.value);
						setSelected('');
					}}
				>
					<option disabled value="">
						Selecione o grupo
					</option>
					{groups.map((g) => (
						<option key={g.id} value={g.id}>
							{g.name}
						</option>
					))}
				</select>
				{!!options?.length && (
					<select
						aria-label="Pedido"
						className="max-w-full rounded p-2"
						style={{ backgroundColor: theme.colors.bgActivity }}
						value={current?.key ?? ''}
						onChange={(e) => setSelected(e.target.value)}
					>
						<option disabled value="">
							Selecione o pedido
						</option>
						{options.map(({ key, request: r }) => (
							<option key={key} value={key}>
								{formatTime(r.at)} · {r.origin.agent} · {r.origin.tabId} · {r.origin.messageId}
							</option>
						))}
					</select>
				)}
			</div>
			{groupId && (
				<CentralBrief key={groupId} groupId={groupId} theme={theme} revision={revision} />
			)}
			{groupId && !current && (
				<p role="status">
					{result?.groupId !== groupId
						? 'Consultando…'
						: !requests
							? 'Leitura indisponível.'
							: selected
								? 'Pedido fora da amostra atual.'
								: 'Sem pedidos com delegação neste grupo.'}
				</p>
			)}
			{current && (
				<>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<h3 className="font-semibold">Pedido {current.request.origin.messageId}</h3>
						<ToolbarButton
							theme={theme}
							onClick={() => {
								setSelected(current.key);
								onSwitch();
							}}
						>
							{executions ? 'Voltar à entrega' : 'Ver execuções do pedido'}
						</ToolbarButton>
					</div>
					<p>{current.request.next} Entrega não confirmada. Aceite desconhecido.</p>
					{[current.request.origin, ...current.request.tasks].map((step, i) => (
						<section
							key={i}
							className="rounded-lg border p-3 space-y-2"
							style={{ borderColor: theme.colors.border }}
						>
							<div className="flex flex-wrap gap-2">
								<strong>
									{i ? 'Destino' : 'Origem'} · {step.agent}
								</strong>
								<Pill theme={theme}>{step.status}</Pill>
								{step.tabRetryStopped && <span>Retomada cancelada</span>}
							</div>
							<p>
								Agente {step.agentId} · Aba {step.tabId} · Mensagem {step.messageId || '?'} ·{' '}
								{step.identity} · Tentativas {step.attempts}
							</p>
							{executions ? (
								step.attemptRuns.length ? (
									step.attemptRuns.map((run) => (
										<div
											className="flex flex-wrap justify-between gap-2 border-t py-2"
											style={{ borderColor: theme.colors.border }}
											key={run.runId}
										>
											<code>{run.runId}</code>
											<span>
												{formatTime(run.createdAt)} · {run.status}
											</span>
										</div>
									))
								) : (
									<p>Sem tentativas com vínculo verificado.</p>
								)
							) : (
								<p>
									Resultado técnico {step.technicalStatus ?? 'desconhecido'} · Artefatos{' '}
									{step.artifacts} · Verificações aprovadas {step.checksPassed} · Falhas{' '}
									{step.checksFailed}
								</p>
							)}
						</section>
					))}
				</>
			)}
		</main>
	);
}
