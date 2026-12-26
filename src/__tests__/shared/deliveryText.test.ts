import { describe, expect, it } from 'vitest';
import { deliveryActions, deliverySections } from '../../shared/deliveryText';

describe('deliveryText', () => {
	it('splits one action per line and keeps prose whole', () => {
		expect(deliveryActions('Rafael: liberar a pasta.\n\nConferir às 10:30.')).toEqual([
			{ who: 'Rafael', what: 'liberar a pasta.' },
			{ who: '', what: 'Conferir às 10:30.' },
		]);
		expect(deliveryActions(undefined)).toEqual([]);
	});

	it('reads the summary, sections and items', () => {
		expect(deliverySections('Resumo.\nFeito:\n- Um\n- Dois\nLivre')).toEqual([
			{ title: '', lines: [{ text: 'Resumo.', item: false }] },
			{
				title: 'Feito',
				lines: [
					{ text: 'Um', item: true },
					{ text: 'Dois', item: true },
					{ text: 'Livre', item: false },
				],
			},
		]);
	});
});
