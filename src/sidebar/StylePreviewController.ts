import * as vscode from 'vscode';
import type { EditorToHostMessage, HostToEditorMessage } from '../shared/messages';
import { styleSample } from '../shared/styleSample';
import { buildEditorWebviewHtml, editorWebviewAssets } from '../editor/editorWebviewHtml';
import { pickCodeTheme, tokenizeSample } from '../editor/shikiHost';
import { StyleStore } from './styleStore';

const PUSH_DEBOUNCE_MS = 120;

/** Shows the shared Markdown editor beside the CSS file with its unsaved CSS applied. */
export class StylePreviewController {
	private panel: vscode.WebviewPanel | undefined;
	private document: vscode.TextDocument | undefined;
	private pushTimer: ReturnType<typeof setTimeout> | undefined;
	private lastSelector: string | null = null;
	private readonly sample = styleSample(vscode.env.language);

	constructor(
		private readonly context: vscode.ExtensionContext,
		private readonly styleStore: StyleStore,
	) {
		context.subscriptions.push(
			vscode.workspace.onDidChangeTextDocument(({ document }) => {
				if (document === this.document) this.schedulePush();
			}),
			vscode.window.onDidChangeTextEditorSelection(event => {
				if (event.textEditor.document === this.document && event.selections.length) {
					this.updateHighlight(event.textEditor);
				}
			}),
			vscode.window.onDidChangeActiveColorTheme(() => void this.pushTokens()),
			vscode.workspace.onDidChangeConfiguration(event => {
				if (event.affectsConfiguration('mdLivePreview.codeTheme')) void this.pushTokens();
			}),
			styleStore.onDidChangeLineNumbers(() => this.pushLineNumbers()),
		);
	}

	async open(id: string, name: string): Promise<void> {
		const uri = await this.styleStore.resolveStyleUri(id);
		if (!uri) return;
		const document = await vscode.workspace.openTextDocument(uri);
		const editor = await vscode.window.showTextDocument(document, { viewColumn: vscode.ViewColumn.One, preview: false });
		this.document = document;
		this.ensurePanel(vscode.l10n.t('Preview: {0}', name));
		this.pushCss();
		this.updateHighlight(editor);
	}

	private ensurePanel(title: string): void {
		if (this.panel) {
			this.panel.title = title;
			this.panel.reveal(vscode.ViewColumn.Beside, true);
			return;
		}
		const extensionUri = this.context.extensionUri;
		const panel = vscode.window.createWebviewPanel(
			'mdLivePreview.stylePreview',
			title,
			{ viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
			{
				enableScripts: true,
				retainContextWhenHidden: true,
				localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'dist'), vscode.Uri.joinPath(extensionUri, 'media')],
			},
		);
		this.panel = panel;
		panel.webview.html = buildEditorWebviewHtml(panel.webview, editorWebviewAssets(extensionUri, panel.webview), { mode: 'sample', title });
		panel.webview.onDidReceiveMessage((message: EditorToHostMessage) => {
			if (message.type !== 'ready' || !this.document) return;
			this.post({
				type: 'init',
				text: this.sample,
				css: this.document.getText(),
				version: 0,
				baseUri: panel.webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media')).toString() + '/',
				codeTheme: pickCodeTheme(),
				lineNumbers: this.styleStore.getLineNumbers(),
			});
			this.post({ type: 'highlightStyleRule', selector: this.lastSelector });
			void this.pushTokens();
		});
		panel.onDidChangeViewState(() => {
			if (!panel.visible) return;
			this.pushCss();
			this.pushLineNumbers();
			this.post({ type: 'highlightStyleRule', selector: this.lastSelector });
		});
		panel.onDidDispose(() => {
			if (this.pushTimer) clearTimeout(this.pushTimer);
			this.pushTimer = undefined;
			this.panel = undefined;
			this.document = undefined;
			this.lastSelector = null;
		});
	}

	private schedulePush(): void {
		if (this.pushTimer) clearTimeout(this.pushTimer);
		this.pushTimer = setTimeout(() => {
			this.pushTimer = undefined;
			this.pushCss();
		}, PUSH_DEBOUNCE_MS);
	}

	private updateHighlight(editor: vscode.TextEditor): void {
		const { document, selection } = editor;
		const selector = selectorAtOffset(document.getText(), document.offsetAt(selection.active));
		if (selector === this.lastSelector) return;
		this.lastSelector = selector;
		this.post({ type: 'highlightStyleRule', selector });
	}

	private pushCss(): void {
		if (this.document) this.post({ type: 'applyCss', css: this.document.getText() });
	}

	private pushLineNumbers(): void {
		this.post({ type: 'setLineNumbers', enabled: this.styleStore.getLineNumbers() });
	}

	private async pushTokens(): Promise<void> {
		const panel = this.panel;
		if (!panel) return;
		const theme = pickCodeTheme();
		const blocks = await tokenizeSample(this.sample);
		if (panel === this.panel && theme === pickCodeTheme()) this.post({ type: 'codeTokens', blocks });
	}

	private post(message: HostToEditorMessage): void {
		void this.panel?.webview.postMessage(message);
	}
}

/**
 * Given a CSS source and a cursor offset, return the selector of the rule the
 * cursor is in — the innermost `{…}` block whose braces surround the offset, or
 * the prelude currently being typed just before a `{`. Comments are stripped and
 * at-rule preludes (`@media …`) are returned verbatim (the preview ignores them).
 * Returns null when the cursor isn't inside any rule.
 */
export function selectorAtOffset(css: string, offset: number): string | null {
	interface Block {
		preludeStart: number;
		preludeEnd: number;
		contentStart: number;
		contentEnd: number;
	}
	const blocks: Block[] = [];
	const stack: Array<{ preludeStart: number; preludeEnd: number; contentStart: number }> = [];
	let segStart = 0;
	let i = 0;
	const n = css.length;
	while (i < n) {
		// Skip comments and strings so braces inside them don't confuse the scan.
		if (css[i] === '/' && css[i + 1] === '*') {
			const end = css.indexOf('*/', i + 2);
			i = end === -1 ? n : end + 2;
			continue;
		}
		const ch = css[i];
		if (ch === '"' || ch === "'") {
			i++;
			while (i < n && css[i] !== ch) {
				if (css[i] === '\\') i++;
				i++;
			}
			i++;
			continue;
		}
		if (ch === '{') {
			stack.push({ preludeStart: segStart, preludeEnd: i, contentStart: i + 1 });
			segStart = i + 1;
		} else if (ch === '}') {
			const b = stack.pop();
			if (b) blocks.push({ ...b, contentEnd: i });
			segStart = i + 1;
		} else if (ch === ';' && stack.length === 0) {
			segStart = i + 1; // top-level statement (e.g. @import …;)
		}
		i++;
	}
	// Any still-open blocks (cursor typing inside an unclosed rule) count too.
	for (const b of stack) {
		blocks.push({ ...b, contentEnd: n });
	}

	const clean = (raw: string): string | null => {
		const s = raw.replace(/\/\*[\s\S]*?\*\//g, ' ').trim();
		return s.length > 0 ? s : null;
	};

	// Innermost block whose *content* contains the offset (deepest = latest opened).
	let bestContent: Block | null = null;
	for (const b of blocks) {
		if (offset > b.contentStart - 1 && offset <= b.contentEnd) {
			if (!bestContent || b.contentStart > bestContent.contentStart) bestContent = b;
		}
	}
	if (bestContent) return clean(css.slice(bestContent.preludeStart, bestContent.preludeEnd));

	// Otherwise the cursor may sit in a prelude being typed (before its `{`).
	let bestPrelude: Block | null = null;
	for (const b of blocks) {
		if (offset >= b.preludeStart && offset <= b.preludeEnd) {
			if (!bestPrelude || b.preludeStart > bestPrelude.preludeStart) bestPrelude = b;
		}
	}
	if (bestPrelude) return clean(css.slice(bestPrelude.preludeStart, bestPrelude.preludeEnd));

	return null;
}
