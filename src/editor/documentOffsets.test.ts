import { expect, test, vi } from 'vitest';
import { EndOfLine, Position, type TextDocument } from 'vscode';
import { editorOffsetAt, positionAtEditorOffset } from './documentOffsets';

vi.mock('vscode', () => ({
	EndOfLine: { LF: 1, CRLF: 2 },
	Position: class {
		constructor(readonly line: number, readonly character: number) {}
	},
}));

test.each([['\n', EndOfLine.LF], ['\r\n', EndOfLine.CRLF]] as const)('editor offsets round-trip with %j line endings', (eol, kind) => {
	const lines = ['本文 🙂', '', '| 維持 | OK |', ''];
	const document = {
		eol: kind,
		lineCount: lines.length,
		offsetAt(position: Position) {
			return lines.slice(0, position.line).reduce((sum, line) => sum + line.length + eol.length, 0) + position.character;
		},
		positionAt(offset: number) {
			let line = 0;
			while (line < lines.length - 1 && offset >= lines[line].length + eol.length) {
				offset -= lines[line].length + eol.length;
				line++;
			}
			return new Position(line, Math.min(offset, lines[line].length));
		},
	} as TextDocument;
	let lineStart = 0;
	for (const [line, text] of lines.entries()) {
		for (let character = 0; character <= text.length; character++) {
			const position = new Position(line, character);
			expect(editorOffsetAt(document, position)).toBe(lineStart + character);
			expect(positionAtEditorOffset(document, lineStart + character)).toEqual(position);
		}
		lineStart += text.length + 1;
	}
});
