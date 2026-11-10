import * as vscode from 'vscode';

/** The webview counts each line break as one character, even in a CRLF file. */
export function editorOffsetAt(document: vscode.TextDocument, position: vscode.Position): number {
	const offset = document.offsetAt(position);
	return document.eol === vscode.EndOfLine.CRLF ? offset - position.line : offset;
}

export function positionAtEditorOffset(document: vscode.TextDocument, offset: number): vscode.Position {
	if (document.eol === vscode.EndOfLine.LF) return document.positionAt(offset);
	// Find the last line whose start, measured in webview offsets, is <= offset.
	let first = 0;
	let last = document.lineCount - 1;
	while (first < last) {
		const mid = Math.ceil((first + last) / 2);
		if (editorOffsetAt(document, new vscode.Position(mid, 0)) <= offset) first = mid;
		else last = mid - 1;
	}
	return document.positionAt(offset + first);
}
