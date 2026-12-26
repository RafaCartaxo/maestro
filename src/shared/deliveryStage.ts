const DELIVERY_STAGE_LABELS: Record<string, string> = {
	planned: 'Planejada',
	running: 'Em andamento',
	quota: 'Espera de cota',
	paused: 'Pausada',
	interrupted: 'Interrompida',
	failed: 'Falhou',
	technical: 'Pronta, falta aceite',
	human: 'Aguarda decisão',
};

const DELIVERY_STEP_LABELS: Record<string, string> = {
	unknown: 'Resultado desconhecido',
	queued: 'Na fila',
	quota: 'Espera de cota',
	completed: 'Resposta encerrada',
	cancelled: 'Cancelada',
	failed: 'Falhou',
	running: 'Em execução',
	waiting: 'Em espera',
	needs_review: 'Em revisão',
	fixing: 'Em correção',
	merged: 'Integrada',
	discarded: 'Descartada',
};

/** Reader-facing name of a request step or of one of its attempts. */
export function deliveryStepLabel(status: string): string {
	return DELIVERY_STEP_LABELS[status] ?? status;
}

/** Reader-facing name of a delivery stage. Any other text is returned unchanged. */
export function deliveryStageLabel(stage: string): string {
	return DELIVERY_STAGE_LABELS[stage] ?? stage;
}
