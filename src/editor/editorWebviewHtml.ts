import * as vscode from 'vscode';
import { escapeAttribute } from '../shared/i18n';

export function editorWebviewAssets(extensionUri: vscode.Uri, webview: vscode.Webview) {
	const resource = (...parts: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, ...parts)).toString();
	return {
		script: resource('dist', 'webview-editor.js'),
		uiStyle: resource('media', 'webview-ui.css'),
		editorStyle: resource('media', 'webview-editor-theme.css'),
		mermaid: resource('dist', 'mermaid-chunk.js'),
		awsShapes: resource('dist', 'aws4-shapes.json'),
	};
}

export function buildEditorWebviewHtml(
	webview: vscode.Webview,
	assets: ReturnType<typeof editorWebviewAssets>,
	options: { title?: string; mode?: 'sample' | 'thumbnail'; nonce?: string } = {},
): string {
	const nonce = options.nonce ?? editorWebviewNonce();
	const styleSources = options.mode === 'thumbnail' ? `${webview.cspSource} blob:` : webview.cspSource;

	return `<!DOCTYPE html>
<html lang="${escapeAttribute(vscode.env.language)}">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} https: data:; style-src ${styleSources} 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src ${webview.cspSource};" />
<link rel="stylesheet" href="${assets.uiStyle}" />
<link rel="stylesheet" href="${assets.editorStyle}" />
<title>${escapeAttribute(options.title ?? 'Markdown Live Preview')}</title>
</head>
<body${options.mode ? ` data-mlp-style-sample="${options.mode}"` : ''}>
<div id="mlp-root"></div>
<script nonce="${nonce}">
	window.mlpMermaidChunkUri = ${JSON.stringify(assets.mermaid)};
	window.mlpAwsShapesUri = ${JSON.stringify(assets.awsShapes)};
	window.mlpNonce = ${JSON.stringify(nonce)};
	window.mlpLocale = ${JSON.stringify(vscode.env.language)};
	window.mlpThumbnail = ${options.mode === 'thumbnail'};
	if (window.mlpThumbnail) {
		document.documentElement.style.cssText = parent.document.documentElement.style.cssText;
		document.body.className = parent.document.body.className;
		document.body.style.cssText = parent.document.body.style.cssText;
	}
</script>
<script nonce="${nonce}" src="${assets.script}"></script>
</body>
</html>`;
}

export function editorWebviewNonce(): string {
	let text = '';
	const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
	for (let i = 0; i < 32; i++) {
		text += possible.charAt(Math.floor(Math.random() * possible.length));
	}
	return text;
}
