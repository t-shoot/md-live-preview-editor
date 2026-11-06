import type { HostToOutlineMessage, OutlineToHostMessage } from '../shared/messages';
import type { HeadingItem } from '../shared/headings';
import { t } from '../shared/i18n';

interface VsCodeApi { postMessage(message: unknown): void; }
declare function acquireVsCodeApi(): VsCodeApi;
const api = acquireVsCodeApi();
const root = document.getElementById('mlp-outline-root')!;
let documentUri: string | undefined;
let selectedKey: string | undefined;
const collapsed = new Set<string>();

function post(message: OutlineToHostMessage): void { api.postMessage(message); }
function renderEmpty(text: string): void {
	root.replaceChildren();
	const p = document.createElement('p');
	p.className = 'mlp-empty';
	p.textContent = text;
	root.appendChild(p);
}
function selectHeading(key: string | undefined): void {
	selectedKey = key;
	for (const row of Array.from(root.querySelectorAll<HTMLElement>('.mlp-outline-item'))) {
		const active = row.dataset.key === key;
		row.classList.toggle('mlp-outline-current', active);
		const jump = row.querySelector<HTMLButtonElement>('.mlp-outline-jump')!;
		if (active) jump.setAttribute('aria-current', 'location');
		else jump.removeAttribute('aria-current');
	}
}

function followHeading(line: number | null): void {
	const row = Array.from(root.querySelectorAll<HTMLElement>('.mlp-outline-item')).find(item => Number(item.dataset.line) === line);
	const changed = row?.dataset.key !== selectedKey;
	selectHeading(row?.dataset.key);
	if (!row || !changed) return;
	// Open only the path to a newly selected heading, leaving other branches alone.
	for (let ancestor = row.parentElement; ancestor && ancestor !== root; ancestor = ancestor.parentElement) {
		if (!ancestor.classList.contains('mlp-outline-children') || !ancestor.hidden) continue;
		ancestor.hidden = false;
		const parent = ancestor.previousElementSibling as HTMLElement;
		collapsed.delete(parent.dataset.key!);
		const toggle = parent.querySelector('.mlp-outline-toggle')!;
		toggle.setAttribute('aria-expanded', 'true');
		toggle.setAttribute('aria-label', t('heading.fold', parent.querySelector('.mlp-outline-text')!.textContent!));
	}
	// Scrolling must never move keyboard focus out of the editor.
	row.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function renderHeadings(headings: HeadingItem[]): void {
	const focused = document.activeElement as HTMLElement | null;
	const focusKey = document.hasFocus() ? focused?.closest<HTMLElement>('.mlp-outline-item')?.dataset.key : undefined;
	const focusToggle = focused?.classList.contains('mlp-outline-toggle');
	const scrollTop = root.scrollTop;
	root.replaceChildren();
	if (headings.length === 0) {
		selectedKey = undefined;
		collapsed.clear();
		renderEmpty(t('outline.empty'));
		return;
	}
	const list = document.createElement('ul');
	list.className = 'mlp-outline-list';
	const stack: Array<{ level: number; children: HTMLUListElement }> = [];
	const occurrences = new Map<string, number>();
	const keys = new Set<string>();
	for (let index = 0; index < headings.length; index++) {
		const heading = headings[index];
		const name = heading.text || t('outline.untitled');
		// Line numbers move during editing; use the label and occurrence to keep
		// selection and collapsed branches attached to the same headings.
		const baseKey = JSON.stringify([heading.level, heading.text]);
		const occurrence = occurrences.get(baseKey) ?? 0;
		occurrences.set(baseKey, occurrence + 1);
		const key = `${baseKey}:${occurrence}`;
		keys.add(key);
		while (stack.length && stack[stack.length - 1].level >= heading.level) stack.pop();
		const node = document.createElement('li');
		const row = document.createElement('div');
		row.className = `mlp-outline-item mlp-outline-level-${heading.level}`;
		row.dataset.key = key;
		row.dataset.line = String(heading.line);
		const hasChildren = (headings[index + 1]?.level ?? 0) > heading.level;
		const children = document.createElement('ul');
		children.className = 'mlp-outline-children';
		children.hidden = collapsed.has(key);
		if (hasChildren) {
			const toggle = document.createElement('button');
			toggle.type = 'button';
			toggle.className = 'mlp-outline-toggle';
			toggle.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 6 5 5 5-5"/></svg>';
			const syncToggle = () => {
				toggle.setAttribute('aria-expanded', String(!children.hidden));
				toggle.setAttribute('aria-label', t(children.hidden ? 'heading.unfold' : 'heading.fold', name));
			};
			syncToggle();
			toggle.addEventListener('click', () => {
				children.hidden = !children.hidden;
				if (children.hidden) collapsed.add(key);
				else collapsed.delete(key);
				syncToggle();
			});
			row.appendChild(toggle);
		} else {
			const spacer = document.createElement('span');
			spacer.className = 'mlp-outline-toggle-spacer';
			spacer.setAttribute('aria-hidden', 'true');
			row.appendChild(spacer);
		}
		const jump = document.createElement('button');
		jump.type = 'button';
		jump.className = 'mlp-outline-jump';
		jump.title = name;
		jump.setAttribute('aria-label', `H${heading.level} ${name}`);
		const level = document.createElement('span');
		level.className = 'mlp-outline-level-label';
		level.textContent = `H${heading.level}`;
		level.setAttribute('aria-hidden', 'true');
		const text = document.createElement('span');
		text.className = 'mlp-outline-text';
		text.textContent = name;
		jump.append(level, text);
		jump.addEventListener('click', () => {
			selectHeading(key);
			post({ type: 'jumpToHeading', line: heading.line });
		});
		row.appendChild(jump);
		node.appendChild(row);
		if (hasChildren) node.appendChild(children);
		(stack[stack.length - 1]?.children ?? list).appendChild(node);
		if (hasChildren) stack.push({ level: heading.level, children });
	}
	root.appendChild(list);
	for (const key of collapsed) if (!keys.has(key)) collapsed.delete(key);
	if (selectedKey && keys.has(selectedKey)) selectHeading(selectedKey);
	else selectedKey = undefined;
	if (focusKey) {
		const row = Array.from(root.querySelectorAll<HTMLElement>('.mlp-outline-item')).find(item => item.dataset.key === focusKey);
		row?.querySelector<HTMLButtonElement>(focusToggle ? '.mlp-outline-toggle' : '.mlp-outline-jump')?.focus({ preventScroll: true });
	}
	root.scrollTop = scrollTop;
}
window.addEventListener('message', (event: MessageEvent<HostToOutlineMessage>) => {
	const message = event.data;
	switch (message.type) {
		case 'update':
			if (documentUri !== message.documentUri) {
				selectedKey = undefined;
				collapsed.clear();
				root.scrollTop = 0;
			}
			documentUri = message.documentUri;
			renderHeadings(message.headings);
			followHeading(message.activeHeadingLine);
			break;
		case 'noDocument':
			documentUri = undefined;
			selectedKey = undefined;
			collapsed.clear();
			renderEmpty(t('outline.noDocument'));
			break;
	}
});
renderEmpty(t('outline.noDocument'));
post({ type: 'ready' });
