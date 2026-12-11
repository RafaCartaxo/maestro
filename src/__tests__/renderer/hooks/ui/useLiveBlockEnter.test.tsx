import { useRef } from 'react';
import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLiveBlockEnter } from '../../../../renderer/hooks/ui/useLiveBlockEnter';

function Feed({ scope, ids }: { scope: string; ids: string[] }) {
	const ref = useRef<HTMLDivElement>(null);
	useLiveBlockEnter(ref, scope, ids);

	return (
		<div ref={ref}>
			{ids.map((id) => (
				<div key={id} data-live-block-id={id} />
			))}
		</div>
	);
}

describe('useLiveBlockEnter', () => {
	const animate = vi.fn();
	const matchMedia = vi.fn();
	const originalAnimate = HTMLElement.prototype.animate;

	beforeEach(() => {
		animate.mockClear();
		matchMedia.mockReturnValue({ matches: false });
		vi.stubGlobal('matchMedia', matchMedia);
		HTMLElement.prototype.animate = animate;
	});

	afterEach(() => {
		HTMLElement.prototype.animate = originalAnimate;
		vi.unstubAllGlobals();
	});

	it('animates only new live blocks, including a response after a transient row is removed', () => {
		const { container, rerender } = render(<Feed scope="one" ids={['user', 'progress']} />);
		expect(animate).not.toHaveBeenCalled();

		rerender(<Feed scope="one" ids={['history', 'user', 'reply', 'tool']} />);
		expect(animate.mock.instances).toEqual([
			container.querySelector('[data-live-block-id="reply"]'),
			container.querySelector('[data-live-block-id="tool"]'),
		]);

		rerender(<Feed scope="one" ids={['history', 'user', 'reply', 'tool']} />);
		rerender(<Feed scope="two" ids={['existing']} />);
		expect(animate).toHaveBeenCalledTimes(2);
	});

	it('honors reduced motion without animating skipped blocks later', () => {
		matchMedia.mockReturnValue({ matches: true });
		const { rerender } = render(<Feed scope="one" ids={[]} />);
		rerender(<Feed scope="one" ids={['first']} />);

		matchMedia.mockReturnValue({ matches: false });
		rerender(<Feed scope="one" ids={['first', 'second']} />);
		expect(animate).toHaveBeenCalledTimes(1);
		expect(animate.mock.instances[0]).toHaveAttribute('data-live-block-id', 'second');
	});
});
