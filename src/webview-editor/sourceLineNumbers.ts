import { GutterMarker, highlightActiveLineGutter, lineNumbers, lineNumberWidgetMarker } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import { isCodeFenceLineHidden } from './cmUtils';

class BlockLineNumber extends GutterMarker {
	constructor(private readonly number: number) { super(); }
	eq(other: BlockLineNumber): boolean { return this.number === other.number; }
	toDOM(): Text { return document.createTextNode(String(this.number)); }
}

function formatSourceLineNumber(number: number, state: EditorState): string {
	const label = String(number);
	if (number > state.doc.lines) return label;
	const line = state.doc.line(number);
	const text = line.text.trimEnd();
	if (!/(?:`{3,}|~{3,})$/.test(text)) return label;
	let node = syntaxTree(state).resolveInner(line.from + text.length, -1);
	while (node.name !== 'FencedCode' && node.parent) node = node.parent;
	if (node.name !== 'FencedCode' || state.doc.lineAt(node.to).number !== number) return label;
	const first = state.doc.lineAt(node.from).number;
	// Preserve the gutter's width even when this is its last (widest) number.
	return isCodeFenceLineHidden(state, first, number, number) ? '\u2007'.repeat(label.length) : label;
}

export const sourceLineNumbers = [
	lineNumbers({ formatNumber: formatSourceLineNumber }),
	highlightActiveLineGutter(),
	// Tables and diagrams replace several lines with one rendered block.
	lineNumberWidgetMarker.of((view, _widget, block) => block.from < block.to
		? new BlockLineNumber(view.state.doc.lineAt(block.from).number)
		: null),
];
