import * as vscode from 'vscode';
import { DocumentSyncSession } from './documentSync';
import type { DocumentOutline } from '../shared/messages';
import { buildEditorWebviewHtml, editorWebviewAssets } from './editorWebviewHtml';

export class MarkdownLivePreviewProvider implements vscode.CustomTextEditorProvider {
	static readonly viewType = 'mdLivePreview.editor';

	private readonly sessions = new Set<DocumentSyncSession>();
	private readonly outlineChanged = new vscode.EventEmitter<void>();
	readonly onDidChangeOutline = this.outlineChanged.event;

	private constructor(
		private readonly context: vscode.ExtensionContext,
		private readonly getCss: () => string,
		private readonly getLineNumbers: () => boolean,
	) {
		context.subscriptions.push(this.outlineChanged);
	}

	static register(
		context: vscode.ExtensionContext,
		getCss: () => string,
		getLineNumbers: () => boolean,
	): { disposable: vscode.Disposable; provider: MarkdownLivePreviewProvider } {
		const provider = new MarkdownLivePreviewProvider(context, getCss, getLineNumbers);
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
		const webview = webviewPanel.webview;
		webview.html = buildEditorWebviewHtml(webview, editorWebviewAssets(this.context.extensionUri, webview));

		const session = new DocumentSyncSession(document, webviewPanel, this.getCss, this.getLineNumbers, () => {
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

	broadcastLineNumbersChanged(): void {
		for (const session of this.sessions) {
			session.notifyLineNumbersChanged();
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

}
