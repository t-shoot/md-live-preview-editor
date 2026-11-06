import * as vscode from 'vscode';
import { DocumentSyncSession } from './documentSync';
import type { DocumentOutline } from '../shared/messages';
import { escapeAttribute } from '../shared/i18n';

export class MarkdownLivePreviewProvider implements vscode.CustomTextEditorProvider {
	static readonly viewType = 'mdLivePreview.editor';

	private readonly sessions = new Set<DocumentSyncSession>();
	private readonly outlineChanged = new vscode.EventEmitter<void>();
	readonly onDidChangeOutline = this.outlineChanged.event;

	private constructor(
		private readonly context: vscode.ExtensionContext,
		private readonly getCss: () => string,
	) {
		context.subscriptions.push(this.outlineChanged);
	}

	static register(
		context: vscode.ExtensionContext,
		getCss: () => string,
	): { disposable: vscode.Disposable; provider: MarkdownLivePreviewProvider } {
		const provider = new MarkdownLivePreviewProvider(context, getCss);
		const disposable = vscode.window.registerCustomEditorProvider(MarkdownLivePreviewProvider.viewType, provider, {
			webviewOptions: { retainContextWhenHidden: true },
			supportsMultipleEditorsPerDocument: true,
		});
		return { disposable, provider };
	}

	resolveCustomTextEditor(document: vscode.TextDocument, webviewPanel: vscode.WebviewPanel): void {
		webviewPanel.webview.options = {
			enableScripts: true,
			localResourceRoots: [
				vscode.Uri.joinPath(this.context.extensionUri, 'dist'),
				vscode.Uri.joinPath(this.context.extensionUri, 'media'),
				// The document's own folder — local image references (e.g.
				// `![](assets/foo.png)`, including ones this extension's own
				// paste/drop feature inserts) resolve relative to here.
				vscode.Uri.joinPath(document.uri, '..'),
			],
		};
		webviewPanel.webview.html = this.buildHtml(webviewPanel.webview);

		const session = new DocumentSyncSession(document, webviewPanel, this.getCss, () => {
			if (webviewPanel.active) this.outlineChanged.fire();
		});
		this.sessions.add(session);

		webviewPanel.onDidDispose(() => {
			session.dispose();
			this.sessions.delete(session);
		});
	}

	/** Called when the enabled CSS snippet set changes, to hot-reload every open panel. */
	broadcastCssChanged(): void {
		for (const session of this.sessions) {
			session.notifyCssChanged();
		}
	}

	/**
	 * Finds the session for the currently active Markdown Live Preview editor
	 * tab, matched by tab viewType and URI — the same tab-lookup pattern
	 * `extension.ts` already uses for the "open with source" command, rather
	 * than tracking webview panel focus separately.
	 */
	private findActiveSession(): DocumentSyncSession | undefined {
		const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
		if (!(input instanceof vscode.TabInputCustom) || input.viewType !== MarkdownLivePreviewProvider.viewType) {
			return undefined;
		}
		const uriKey = input.uri.toString();
		const sessions = Array.from(this.sessions).filter((session) => session.getDocument().uri.toString() === uriKey);
		return sessions.find((session) => session.isActive) ?? sessions[0];
	}

	/** Include identity so the outline does not carry selection into another document. */
	getActiveOutline(): { documentUri: string } & DocumentOutline | undefined {
		const session = this.findActiveSession();
		if (!session) return undefined;
		return { documentUri: session.getDocument().uri.toString(), ...session.getOutline() };
	}

	/** Asks the currently active Markdown Live Preview panel to move its cursor to the given line. */
	jumpToActiveHeading(line: number): void {
		this.findActiveSession()?.jumpToLine(line);
	}

	private buildHtml(webview: vscode.Webview): string {
		const scriptUri = webview.asWebviewUri(
			vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview-editor.js'),
		);
		const uiStyleUri = webview.asWebviewUri(
			vscode.Uri.joinPath(this.context.extensionUri, 'media', 'webview-ui.css'),
		);
		const styleUri = webview.asWebviewUri(
			vscode.Uri.joinPath(this.context.extensionUri, 'media', 'webview-editor-theme.css'),
		);
		// Mermaid ships as its own bundle, loaded only once a document actually
		// contains a diagram (see webview-editor/mermaidLoader.ts). The webview
		// can't build this URI itself — `asWebviewUri` is host-side API — so it's
		// handed over here, along with the nonce the loader must stamp on the
		// <script> tag to satisfy the CSP below.
		const mermaidChunkUri = webview.asWebviewUri(
			vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'mermaid-chunk.js'),
		);
		// The AWS shape table is data, not code, so the webview fetches it rather
		// than loading it as a script — but it still cannot build the URI itself.
		const awsShapesUri = webview.asWebviewUri(
			vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'aws4-shapes.json'),
		);
		const nonce = getNonce();

		return `<!DOCTYPE html>
<html lang="${escapeAttribute(vscode.env.language)}">
<head>
	<meta charset="UTF-8" />
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} https: data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src ${webview.cspSource};" />
	<link rel="stylesheet" href="${uiStyleUri}" />
	<link rel="stylesheet" href="${styleUri}" />
	<title>Markdown Live Preview</title>
</head>
<body>
	<div id="mlp-root"></div>
	<script nonce="${nonce}">
		window.mlpMermaidChunkUri = ${JSON.stringify(mermaidChunkUri.toString())};
		window.mlpAwsShapesUri = ${JSON.stringify(awsShapesUri.toString())};
		window.mlpNonce = ${JSON.stringify(nonce)};
		window.mlpLocale = ${JSON.stringify(vscode.env.language)};
	</script>
	<script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
	}
}

function getNonce(): string {
	let text = '';
	const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
	for (let i = 0; i < 32; i++) {
		text += possible.charAt(Math.floor(Math.random() * possible.length));
	}
	return text;
}
