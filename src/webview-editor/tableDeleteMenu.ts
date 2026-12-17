import { t } from '../shared/i18n';

type Position = { x: number; y: number };

export function openTableDeleteMenu(
	parent: HTMLElement,
	position: Position,
	actions: { row?: () => void; column?: () => void },
	restoreFocus: () => void,
): void {
	parent.querySelector('.mlp-table-delete-menu')?.remove();
	const menu = document.createElement('div');
	menu.className = 'mlp-table-delete-menu';
	menu.setAttribute('popover', 'auto');
	menu.setAttribute('role', 'group');
	menu.setAttribute('aria-label', t('table.actions'));
	menu.tabIndex = -1;
	for (const [label, action] of [
		[t('table.deleteRow'), actions.row],
		[t('table.deleteColumn'), actions.column],
	] as const) {
		const button = document.createElement('button');
		button.type = 'button';
		button.textContent = label;
		button.disabled = !action;
		button.addEventListener('click', () => {
			menu.hidePopover();
			action?.();
		});
		menu.appendChild(button);
	}
	menu.addEventListener('keydown', event => {
		if (event.key !== 'Escape') return;
		event.preventDefault();
		event.stopPropagation();
		menu.hidePopover();
		restoreFocus();
	});
	menu.addEventListener('toggle', event => {
		if (event.newState === 'closed') menu.remove();
	});
	parent.appendChild(menu);
	menu.showPopover();
	const bounds = menu.getBoundingClientRect();
	menu.style.left = `${Math.max(0, Math.min(position.x, window.innerWidth - bounds.width))}px`;
	menu.style.top = `${Math.max(0, Math.min(position.y, window.innerHeight - bounds.height))}px`;
	(menu.querySelector<HTMLButtonElement>('button:enabled') ?? menu).focus({ preventScroll: true });
}
