import * as vscode from 'vscode';
import type { HostToSidebarMessage, SidebarSettings, SidebarToHostMessage } from '../shared/messages';
import { StyleStore } from './styleStore';
import { StylePreviewController } from './StylePreviewController';
import { escapeAttribute } from '../shared/i18n';
import { styleSample } from '../shared/styleSample';
import { buildEditorWebviewHtml, editorWebviewAssets, editorWebviewNonce } from '../editor/editorWebviewHtml';
import { tokenizeSample } from '../editor/shikiHost';

const CONFIG_SECTION = 'mdLivePreview';

export class StyleManagerViewProvider implements vscode.WebviewViewProvider {
	static readonly viewType = 'mdLivePreview.styleManager';

	private view: vscode.WebviewView | undefined;
	private revision = 0;
	private readonly sample = styleSample(vscode.env.language);
	private readonly preview: StylePreviewController;

	constructor(
		private readonly context: vscode.ExtensionContext,
		private readonly styleStore: StyleStore,
	) {
		this.preview = new StylePreviewController(context, styleStore);
		this.styleStore.onDidChange(() => void this.pushStyles());
		// Re-push when the surfaced settings change or the color theme flips, so the
		// settings controls and the preview thumbnails' light/dark rendering stay current.
		this.context.subscriptions.push(
			vscode.workspace.onDidChangeConfiguration((e) => {
				if (
					e.affectsConfiguration(`${CONFIG_SECTION}.defaultEditor`) ||
					e.affectsConfiguration(`${CONFIG_SECTION}.codeTheme`)
				) {
					void this.pushStyles();
				}
			}),
			vscode.window.onDidChangeActiveColorTheme(() => void this.pushStyles()),
			styleStore.onDidChangeLineNumbers(() => void this.pushStyles()),
		);
	}

	resolveWebviewView(webviewView: vscode.WebviewView): void {
		this.view = webviewView;
		webviewView.webview.options = {
			enableScripts: true,
			localResourceRoots: [
				vscode.Uri.joinPath(this.context.extensionUri, 'dist'),
				vscode.Uri.joinPath(this.context.extensionUri, 'media'),
			],
		};
		webviewView.webview.html = this.buildHtml(webviewView.webview);
		webviewView.webview.onDidReceiveMessage((message: SidebarToHostMessage) => void this.handleMessage(message));
		webviewView.onDidDispose(() => {
			if (this.view === webviewView) {
				this.view = undefined;
			}
		});
	}

	async createNewStyle(): Promise<void> {
		const uri = await this.styleStore.createNewStyle();
		// Open the new file with the live preview beside it, same as the edit action.
		const name = uri.path.split('/').pop() ?? '';
		await this.preview.open(name, name);
	}

	private async handleMessage(message: SidebarToHostMessage): Promise<void> {
		switch (message.type) {
			case 'ready':
				await this.pushStyles();
				break;
			case 'toggle':
				await this.styleStore.setEnabled(message.id, message.enabled);
				break;
			case 'newStyle':
				await this.createNewStyle();
				break;
			case 'openStyle':
				// Open the CSS on the left and a live preview beside it on the right.
				await this.preview.open(message.id, message.id);
				break;
			case 'duplicateStyle':
				await this.styleStore.duplicateStyle(message.id);
				break;
			case 'renameStyle':
				await this.renameStyle(message.id);
				break;
			case 'deleteStyle':
				await this.styleStore.deleteStyle(message.id);
				break;
			case 'setSetting':
				await vscode.workspace
					.getConfiguration(CONFIG_SECTION)
					.update(message.key, message.value, vscode.ConfigurationTarget.Global);
				break;
			case 'setLineNumbers':
				await this.styleStore.setLineNumbers(message.enabled);
				break;
		}
	}

	private async renameStyle(id: string): Promise<void> {
		const current = id.replace(/\.css$/i, '');
		const input = await vscode.window.showInputBox({
			title: vscode.l10n.t('Rename style'),
			value: current,
			prompt: vscode.l10n.t('New name (.css is added automatically)'),
			validateInput: (v) => (v.trim().length === 0 ? vscode.l10n.t('Enter a name') : undefined),
		});
		if (input === undefined) return; // cancelled
		try {
			await this.styleStore.renameStyle(id, input);
		} catch {
			await vscode.window.showErrorMessage(vscode.l10n.t('Could not rename to "{0}" — a style with that name already exists.', input));
		}
	}

	private getSettings(): SidebarSettings {
		const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
		return {
			defaultEditor: config.get<string>('defaultEditor', 'prompt'),
			codeTheme: config.get<string>('codeTheme', 'auto'),
			lineNumbers: this.styleStore.getLineNumbers(),
		};
	}

	private async pushStyles(): Promise<void> {
		const view = this.view;
		if (!view) return;
		const revision = ++this.revision;
		const [styles, blocks] = await Promise.all([this.styleStore.listEntries(), tokenizeSample(this.sample)]);
		if (this.view !== view || this.revision !== revision) return;
		const msg: HostToSidebarMessage = {
			type: 'init',
			styles,
			settings: this.getSettings(),
			sample: { text: this.sample, blocks },
		};
		void view.webview.postMessage(msg);
	}

	private buildHtml(webview: vscode.Webview): string {
		const scriptUri = webview.asWebviewUri(
			vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview-sidebar.js'),
		);
		const uiStyleUri = webview.asWebviewUri(
			vscode.Uri.joinPath(this.context.extensionUri, 'media', 'webview-ui.css'),
		);
		const styleUri = webview.asWebviewUri(
			vscode.Uri.joinPath(this.context.extensionUri, 'media', 'webview-sidebar-style.css'),
		);
		const nonce = editorWebviewNonce();
		const assets = editorWebviewAssets(this.context.extensionUri, webview);
		const thumbnailAssets = {
			__MLP_SCRIPT__: { url: assets.script, type: 'text/javascript' },
			__MLP_UI_STYLE__: { url: assets.uiStyle, type: 'text/css' },
			__MLP_EDITOR_STYLE__: { url: assets.editorStyle, type: 'text/css' },
		};
		const thumbnailHtml = buildEditorWebviewHtml(webview, {
			...assets, script: '__MLP_SCRIPT__', uiStyle: '__MLP_UI_STYLE__', editorStyle: '__MLP_EDITOR_STYLE__',
		}, { mode: 'thumbnail', nonce });

		return `<!DOCTYPE html>
<html lang="${escapeAttribute(vscode.env.language)}">
<head>
	<meta charset="UTF-8" />
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} blob: 'unsafe-inline'; script-src 'nonce-${nonce}'; frame-src 'self'; img-src ${webview.cspSource} https: data:; connect-src ${webview.cspSource};" />
	<link rel="stylesheet" href="${uiStyleUri}" />
	<link rel="stylesheet" href="${styleUri}" />
	<title>${escapeAttribute(vscode.l10n.t('Settings & Themes'))}</title>
</head>
<body>
	<div id="mlp-sidebar-root"></div>
	<script nonce="${nonce}">
		window.mlpLocale = ${JSON.stringify(vscode.env.language)};
		window.mlpThumbnailHtml = ${JSON.stringify(thumbnailHtml).replace(/</g, '\\u003c')};
		window.mlpThumbnailAssets = ${JSON.stringify(thumbnailAssets)};
	</script>
	<script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
	}
}
