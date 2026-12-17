import type { HostToEditorMessage, HostToSidebarMessage, SidebarSettings, SidebarToHostMessage, StyleEntry } from '../shared/messages';
import { t } from '../shared/i18n';
import { setControlIcon, type ControlIcon } from '../shared/controlIcons';

interface VsCodeApi {
	postMessage(message: unknown): void;
}
declare function acquireVsCodeApi(): VsCodeApi;
const api = acquireVsCodeApi();

function post(message: SidebarToHostMessage): void {
	api.postMessage(message);
}

const root = document.getElementById('mlp-sidebar-root')!;

declare global {
	interface Window {
		mlpThumbnailHtml: string;
		mlpThumbnailAssets: Record<string, { url: string; type: string }>;
	}
}

let thumbnailHtml: Promise<string> | undefined;

function loadThumbnailHtml(): Promise<string> {
	// VS Code resolves extension resources for the sidebar webview. Its child
	// frames reuse the same bytes through local URLs.
	thumbnailHtml ??= Promise.all(Object.entries(window.mlpThumbnailAssets).map(async ([key, asset]) => {
		const response = await fetch(asset.url);
		if (!response.ok) throw new Error(`Cannot load thumbnail asset: ${key}`);
		const blob = new Blob([await response.arrayBuffer()], { type: asset.type });
		return [key, URL.createObjectURL(blob)] as const;
	})).then(resources => resources.reduce((html, [key, url]) => html.replace(key, url), window.mlpThumbnailHtml));
	return thumbnailHtml;
}

function iconButton(kind: ControlIcon, title: string, onClick: () => void): HTMLButtonElement {
	const btn = document.createElement('button');
	btn.className = 'mlp-action';
	btn.title = title;
	btn.setAttribute('aria-label', title);
	btn.dataset.action = kind;
	setControlIcon(btn, kind);
	btn.addEventListener('click', (e) => {
		e.stopPropagation();
		onClick();
	});
	return btn;
}

function buildPreview(style: StyleEntry, sample: HostToSidebarMessage['sample'], lineNumbers: boolean): HTMLElement {
	const preview = document.createElement('div');
	preview.className = 'mlp-preview';
	const frame = document.createElement('iframe');
	frame.loading = 'lazy';
	frame.tabIndex = -1;
	frame.setAttribute('aria-hidden', 'true');
	frame.title = style.name;
	const post = (message: HostToEditorMessage) => frame.contentWindow?.postMessage(message, '*');
	void loadThumbnailHtml().then(html => {
		if (!preview.isConnected) return;
		frame.srcdoc = html;
		frame.addEventListener('load', () => {
			post({
				type: 'init', text: sample.text, css: style.css,
				version: 0, baseUri: '', codeTheme: '', lineNumbers,
			});
			post({ type: 'codeTokens', blocks: sample.blocks });
		}, { once: true });
		preview.appendChild(frame);
	}).catch(error => {
		thumbnailHtml = undefined;
		console.error(error);
	});
	return preview;
}

function buildCard(style: StyleEntry, sample: HostToSidebarMessage['sample'], lineNumbers: boolean): HTMLElement {
	const card = document.createElement('div');
	card.className = 'mlp-card' + (style.enabled ? ' mlp-card-selected' : '');

	const head = document.createElement('div');
	head.className = 'mlp-card-head';

	const radio = document.createElement('span');
	radio.className = 'mlp-radio';

	const name = document.createElement('span');
	name.className = 'mlp-name';
	name.textContent = style.name;

	head.append(radio, name);

	if (style.enabled) {
		const badge = document.createElement('span');
		badge.className = 'mlp-badge';
		badge.textContent = t('sidebar.applied');
		head.appendChild(badge);
	}

	const actions = document.createElement('div');
	actions.className = 'mlp-actions';
	actions.append(
		iconButton('edit', t('sidebar.editCss'), () => post({ type: 'openStyle', id: style.id })),
		iconButton('copy', t('sidebar.duplicate'), () => post({ type: 'duplicateStyle', id: style.id })),
		iconButton('rename', t('sidebar.rename'), () => post({ type: 'renameStyle', id: style.id })),
		iconButton('delete', t('sidebar.delete'), () => post({ type: 'deleteStyle', id: style.id })),
	);
	head.appendChild(actions);

	card.appendChild(head);
	card.appendChild(buildPreview(style, sample, lineNumbers));

	// Clicking a card applies this theme; clicking the already-applied one is a
	// no-op (there must always be exactly one theme active, so selection can't be
	// cleared this way — exclusive selection among the others is enforced by the host).
	card.addEventListener('click', () => {
		if (style.enabled) return;
		post({ type: 'toggle', id: style.id, enabled: true });
	});

	return card;
}

function buildSelect(
	label: string,
	value: string,
	options: Array<[string, string]>,
	onChange: (v: string) => void,
): HTMLElement {
	const wrap = document.createElement('label');
	wrap.className = 'mlp-field';
	const span = document.createElement('span');
	span.className = 'mlp-field-label';
	span.textContent = label;
	const select = document.createElement('select');
	select.className = 'mlp-select';
	for (const [val, text] of options) {
		const opt = document.createElement('option');
		opt.value = val;
		opt.textContent = text;
		if (val === value) opt.selected = true;
		select.appendChild(opt);
	}
	select.addEventListener('change', () => onChange(select.value));
	wrap.append(span, select);
	return wrap;
}

function buildSettings(settings: SidebarSettings): HTMLElement {
	const section = document.createElement('div');
	section.className = 'mlp-settings';

	const title = document.createElement('div');
	title.className = 'mlp-section-title';
	title.textContent = t('sidebar.settings');
	section.appendChild(title);

	section.appendChild(
		buildSelect(
			t('sidebar.defaultEditor'),
			settings.defaultEditor,
			[
				['prompt', t('sidebar.defaultEditor.prompt')],
				['livePreview', t('sidebar.defaultEditor.livePreview')],
				['default', t('sidebar.defaultEditor.default')],
			],
			(v) => post({ type: 'setSetting', key: 'defaultEditor', value: v }),
		),
	);
	section.appendChild(
		buildSelect(
			t('sidebar.codeTheme'),
			settings.codeTheme,
			[
				['auto', t('sidebar.codeTheme.auto')],
				['dark-plus', 'VS Code Dark+'],
				['light-plus', 'VS Code Light+'],
				['github-dark', 'GitHub Dark'],
				['github-light', 'GitHub Light'],
			],
			(v) => post({ type: 'setSetting', key: 'codeTheme', value: v }),
		),
	);
	section.appendChild(
		buildSelect(
			t('sidebar.lineNumbers'),
			settings.lineNumbers ? 'show' : 'hide',
			[
				['show', t('sidebar.lineNumbers.show')],
				['hide', t('sidebar.lineNumbers.hide')],
			],
			(v) => post({ type: 'setLineNumbers', enabled: v === 'show' }),
		),
	);

	return section;
}

function render(styles: StyleEntry[], settings: SidebarSettings, sample: HostToSidebarMessage['sample']): void {
	root.innerHTML = '';

	const themesSection = document.createElement('div');
	themesSection.className = 'mlp-themes';

	const title = document.createElement('div');
	title.className = 'mlp-section-title';
	title.textContent = t('sidebar.cssThemes');
	themesSection.appendChild(title);

	if (styles.length === 0) {
		const empty = document.createElement('p');
		empty.className = 'mlp-empty';
		empty.textContent = t('sidebar.noStyles');
		themesSection.appendChild(empty);
	} else {
		const hint = document.createElement('p');
		hint.className = 'mlp-hint';
		hint.textContent = t('sidebar.pickHint');
		themesSection.appendChild(hint);

		const list = document.createElement('div');
		list.className = 'mlp-card-list';
		for (const style of styles) {
			list.appendChild(buildCard(style, sample, settings.lineNumbers));
		}
		themesSection.appendChild(list);
	}

	const newButton = document.createElement('button');
	newButton.className = 'mlp-new-style';
	newButton.textContent = t('sidebar.newStyle');
	newButton.addEventListener('click', () => post({ type: 'newStyle' }));
	themesSection.appendChild(newButton);

	// Settings on top, CSS themes at the bottom.
	root.appendChild(buildSettings(settings));
	root.appendChild(themesSection);
}

window.addEventListener('message', (event: MessageEvent<HostToSidebarMessage>) => {
	if (event.data.type === 'init') {
		render(event.data.styles, event.data.settings, event.data.sample);
	}
});

post({ type: 'ready' });
