import { CentralBrief } from './CentralBrief';
import { useState } from 'react';
import { useCentralRead } from './useCentralRead';
import type { Theme } from '../../types';
import { useSessionStore } from '../../stores/sessionStore';
import { formatTime } from './dashboardHelpers';
import { Pill, ToolbarButton } from './dashboardPrimitives';
import { deliveryStepLabel } from '../../../shared/deliveryStage';

const readRequests = (id: string) => window.maestro.agentRun.deliveries(id);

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
	const result = useCentralRead(groupId, revision, readRequests);
	const [selected, setSelected] = useState('');
	const requests = result?.data;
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
		<main className="overflow-y-auto p-3 space-y-4 text-sm sm:p-5">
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
			</div>
			{groupId && (
				// Kept mounted so the search and the chosen card survive a visit to Execuções.
				<div hidden={executions}>
					<CentralBrief key={groupId} groupId={groupId} theme={theme} revision={revision} />
				</div>
			)}
			<div className="flex flex-wrap items-center gap-3">
				<h3 className="font-semibold">Pedidos entre agentes</h3>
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
								{formatTime(r.at)} · {r.origin.agent}
							</option>
						))}
					</select>
				)}
			</div>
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
						<p className="min-w-0 flex-1 basis-60">{current.request.next}</p>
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
					<p className="text-xs" style={{ color: theme.colors.textDim }}>
						Uma resposta encerrada não confirma a entrega nem o aceite.
					</p>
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
								<Pill theme={theme}>{deliveryStepLabel(step.status)}</Pill>
								{step.callbackTimedOutAt !== undefined && (
									<span>Prazo de retorno esgotado em {formatTime(step.callbackTimedOutAt)}</span>
								)}
								{step.tabRetryStopped && <span>Retomada cancelada</span>}
							</div>
							{executions ? (
								step.attemptRuns.length ? (
									step.attemptRuns.map((run, n) => (
										<div
											className="flex flex-wrap justify-between gap-2 border-t py-2"
											style={{ borderColor: theme.colors.border }}
											key={run.runId}
										>
											<span>Tentativa {n + 1}</span>
											<span>
												{formatTime(run.createdAt)} · {deliveryStepLabel(run.status)}
											</span>
										</div>
									))
								) : (
									<p>Sem tentativas com vínculo verificado.</p>
								)
							) : (
								<p>
									{step.attempts} {step.attempts === 1 ? 'tentativa' : 'tentativas'} · Artefatos{' '}
									{step.artifacts} · Verificações aprovadas {step.checksPassed} · Falhas{' '}
									{step.checksFailed}
								</p>
							)}
							<details className="text-xs">
								<summary className="cursor-pointer">Identificadores</summary>
								<p>
									Agente {step.agentId} · Aba {step.tabId} · Mensagem {step.messageId || '?'} ·{' '}
									{step.identity} · Tentativas {step.attempts}
								</p>
								{executions &&
									step.attemptRuns.map((run) => (
										<code className="block break-all" key={run.runId}>
											{run.runId}
										</code>
									))}
							</details>
						</section>
					))}
				</>
			)}
		</main>
	);
}
