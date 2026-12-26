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

/** Reader-facing name of a delivery stage. Any other text is returned unchanged. */
export function deliveryStageLabel(stage: string): string {
	return DELIVERY_STAGE_LABELS[stage] ?? stage;
}
