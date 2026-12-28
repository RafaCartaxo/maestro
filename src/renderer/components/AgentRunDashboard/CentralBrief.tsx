import { useState } from 'react';
import type { Theme } from '../../types';
import { useSessionStore } from '../../stores/sessionStore';
import { DetailLine, Pill } from './dashboardPrimitives';
import { formatTime } from './dashboardHelpers';
import { useCentralRead } from './useCentralRead';
import { deliveryStageLabel } from '../../../shared/deliveryStage';
import { deliveryActions, deliverySections } from '../../../shared/deliveryText';

const readSummary = (id: string) => window.maestro.agentRun.centralSummary(id);

export function CentralBrief({
	theme,
	groupId,
	revision,
}: {
	theme: Theme;
	groupId: string;
	revision: number;
}) {
	const result = useCentralRead(groupId, revision, readSummary);
	const snapshot =
		result?.data ?? (result ? { status: 'unavailable' as const, summary: undefined } : undefined);
	const [search, setSearch] = useState('');
	const [selected, setSelected] = useState('');
	const busy = useSessionStore(
		(s) => s.sessions.filter((a) => a.groupId === groupId && a.state === 'busy').length
	);
	const now = Date.now();
	const [filter, setFilter] = useState('Todos');
	const b = snapshot?.summary;
	const all = b?.cards ?? [];
	const filters = [
		{ label: 'Todos', items: all },
		{ label: 'Prioridades', items: all.filter((c) => c.order) },
		{ label: 'Conferir', items: b?.daily ? all.filter((c) => c.review) : undefined },
		{
			label: 'Sem comentário',
			items: b?.daily ? all.filter((c) => !c.state && !c.comment) : undefined,
		},
	];
	const active = filters.find((f) => f.label === filter && f.items) ?? filters[0];
	const cards =
		active.items?.filter((c) =>
			[
				c.id,
				c.status,
				c.title,
				c.state,
				c.category,
				...c.dependencies,
				...c.scenarios.map((item) => item.id),
			]
				.join(' ')
				.toLowerCase()
				.includes(search.toLowerCase().trim())
		) ?? [];
	const card = cards.find((c) => c.id === selected) ?? cards[0];
	const expiry = Date.parse(b?.validUntil ?? '');
	const hashes = [b?.revision, b?.runRevision, b?.head].filter(
		(v): v is string => !!v && /^[0-9a-f]{7,64}$/i.test(v)
	);
	const divergent = hashes.some((a) => hashes.some((c) => !a.startsWith(c) && !c.startsWith(a)));
	return (
		<section
			aria-label="Ficha do grupo"
			className="rounded-lg border p-4 space-y-3 break-words"
			style={{ borderColor: theme.colors.border, backgroundColor: theme.colors.bgActivity }}
		>
			<div className="flex items-center gap-2 flex-wrap">
				<strong className="mr-auto">{b?.name ?? 'Atividade do grupo'}</strong>
				{busy > 0 && <Pill theme={theme}>{busy} em atividade</Pill>}
				{b?.stage && (
					<Pill theme={theme}>
						{b.failureLabel ??
							(b.stage === 'technical' && b.accepted ? 'Aceita' : deliveryStageLabel(b.stage))}
					</Pill>
				)}
				{b && Number.isFinite(expiry) && (
					<Pill theme={theme} tone={expiry <= now ? theme.colors.warning : undefined}>
						{expiry <= now
							? b.observer
								? 'Ficha vencida'
								: 'Observação vencida'
							: 'Observação vigente'}
					</Pill>
				)}
				{b?.observer === null ? (
					<Pill theme={theme} tone={theme.colors.warning}>
						Observador inválido
					</Pill>
				) : (
					b?.observer &&
					(Date.parse(b.observer.validUntil) <= now ? (
						<Pill theme={theme} tone={theme.colors.warning}>
							Observador sem atualização
						</Pill>
					) : (
						<Pill theme={theme}>Observador ativo</Pill>
					))
				)}
			</div>
			{!b ? (
				<p>
					{!snapshot
						? 'Lendo ficha…'
						: snapshot.status === 'missing'
							? 'Grupo sem ficha no board.'
							: snapshot.status === 'unconfigured'
								? 'Board local não configurado.'
								: 'Ficha local indisponível. Confira a configuração e atualize.'}
				</p>
			) : (
				<div className="flex flex-wrap gap-4">
					<div className="min-w-0 flex-1 basis-80 space-y-3">
						<div className="border-l-2 pl-3" style={{ borderColor: theme.colors.accent }}>
							<strong style={{ color: theme.colors.accent }}>Próxima ação</strong>
							<dl className="mt-1 space-y-1.5">
								{deliveryActions(b.next).map(({ who, what }, i) => (
									<div key={i} className="sm:flex sm:gap-3">
										{who && <dt className="shrink-0 font-semibold sm:w-40">{who}</dt>}
										<dd className="min-w-0">{what}</dd>
									</div>
								))}
							</dl>
						</div>
						{b.blocker && <p style={{ color: theme.colors.warning }}>Impedimento: {b.blocker}</p>}
						<div>
							<strong>{b.task}</strong>
							<p className="text-xs">
								Atualizada em {formatTime(b.at)} por {b.agent}
							</p>
						</div>
						{deliverySections(b.note).map(({ title, lines }, i) => (
							<div key={i} className="max-w-3xl">
								{title && (
									<h4 className="mb-1 font-semibold" style={{ color: theme.colors.accent }}>
										{title}
									</h4>
								)}
								{lines.map(({ text, item }, line) =>
									item ? (
										<p key={line} className="flex gap-2 py-0.5">
											<span aria-hidden="true">•</span>
											<span className="min-w-0">{text}</span>
										</p>
									) : (
										<p key={line}>{text}</p>
									)
								)}
							</div>
						))}
						{b.acceptance && (
							<p>
								<strong>Pronta quando:</strong> {b.acceptance}
							</p>
						)}
						<p className="text-xs font-medium">
							Prova técnica {b.proof}. Aceite funcional depende da decisão por cartão.
						</p>
						{divergent && (
							<p style={{ color: theme.colors.warning }}>
								Revisões divergentes. Confira a revisão executada.
							</p>
						)}
						<details className="space-y-3">
							<summary className="cursor-pointer text-xs">Detalhes técnicos</summary>
							<div className="grid grid-cols-2 gap-3">
								<DetailLine
									label="Lote / tentativa"
									value={b.batch ? b.batch + ' · ' + b.attempt : 'Sem lote'}
								/>
								<DetailLine
									label="Atualização"
									value={b.record ? formatTime(b.at) + ' · ' + b.record : 'Sem registro'}
								/>
								<DetailLine
									label="Observação / validade"
									value={
										[b.observed, b.validUntil || (b.renew && 'Renovar ' + b.renew)]
											.filter(Boolean)
											.join(' / ') || 'Sem observação'
									}
								/>
							</div>
							<div
								className="grid grid-cols-3 gap-2 border-t pt-3"
								style={{ borderColor: theme.colors.border }}
							>
								<DetailLine label="Declarada" value={b.revision || '?'} />
								<DetailLine label="Rodada" value={b.runRevision || '?'} />
								<DetailLine label="Git observado" value={b.head || '?'} />
							</div>
							<DetailLine
								label="Painel"
								value={[b.run, b.runStatus].filter(Boolean).join(' · ') || 'Sem rodada informada'}
							/>
							<DetailLine
								label="CLI local · indício por nome"
								value={[b.cli, b.warning].filter(Boolean).join(' · ') || 'Sem resultado informado'}
							/>
						</details>
					</div>
					{!!b.cards.length && (
						<aside className="basis-64 grow min-w-0 space-y-2">
							<p className="text-xs">
								{b.demand} · {b.cards.length} cartões · {b.day || 'Sem detalhe diário'}
							</p>
							<div role="group" aria-label="Filtros de cartões" className="flex flex-wrap gap-1">
								{filters.map((f) => (
									<button
										key={f.label}
										type="button"
										disabled={!f.items}
										aria-pressed={active === f}
										className="rounded-md border px-2 py-1 text-xs disabled:opacity-60 hover:bg-white/10"
										style={{
											borderColor: active === f ? theme.colors.accent : theme.colors.border,
											color: active === f ? theme.colors.accent : theme.colors.textMain,
										}}
										onClick={() => setFilter(f.label)}
									>
										{f.label} · {f.items?.length ?? 'indisponível'}
									</button>
								))}
							</div>
							<input
								type="search"
								aria-label="Buscar cartão"
								placeholder="Cartão, título, estado ou cenário"
								className="w-full rounded border px-3 py-2 text-xs"
								style={{ backgroundColor: theme.colors.bgMain, borderColor: theme.colors.border }}
								value={search}
								onChange={(e) => setSearch(e.target.value)}
							/>
							<div className="max-h-44 overflow-y-auto">
								{cards.map((c) => (
									<button
										key={c.id}
										type="button"
										aria-pressed={card === c}
										onClick={() => setSelected(c.id)}
										className="flex w-full justify-between gap-2 p-2 text-xs rounded hover:bg-white/10"
										style={{
											backgroundColor: card === c ? theme.colors.bgMain : undefined,
											color: card === c ? theme.colors.accent : undefined,
										}}
									>
										<strong>
											{c.order && <span title="Ordem histórica">Ref. {c.order} · </span>}
											{c.id}
										</strong>
										{c.review ? 'Conferir · ' : ''}
										{c.status}
									</button>
								))}
								{!cards.length && <p>Nenhum cartão encontrado.</p>}
							</div>
							{card && (
								<div
									className="rounded border p-3 space-y-2 text-xs"
									style={{ borderColor: theme.colors.border }}
								>
									<strong>
										{card.id} {card.title}
									</strong>
									<p>Jira observado · {card.status || 'Sem estado confirmado'}</p>
									{card.review && (
										<p style={{ color: theme.colors.warning }}>
											Alerta para conferência. Jira e comentário de QA divergem.
										</p>
									)}
									{(card.order || card.category || card.reason || card.dependencies.length > 0) && (
										<div
											className="space-y-1 border-t pt-2"
											style={{ borderColor: theme.colors.border }}
										>
											<strong>Referência histórica</strong>
											<p>
												{[
													b.reference,
													card.order && 'Ordem ' + card.order,
													card.category,
													card.reason,
												]
													.filter(Boolean)
													.join(' · ')}
											</p>
											{!!card.dependencies.length && (
												<p>Dependências da referência histórica · {card.dependencies.join(', ')}</p>
											)}
										</div>
									)}
									<p>
										{b.daily
											? [card.state || 'Sem comentário do cartão nesta Daily', card.comment]
													.filter(Boolean)
													.join(' · ')
											: 'Daily indisponível'}
									</p>
									{b.daily &&
										card.scenarios.map((item) => (
											<p key={item.id}>
												{[item.id, item.state, item.text].filter(Boolean).join(' · ')}
											</p>
										))}
									<p>
										A ausência de comentário não indica reprovação. A Daily não confirma aceite.
									</p>
								</div>
							)}
						</aside>
					)}
				</div>
			)}
		</section>
	);
}
