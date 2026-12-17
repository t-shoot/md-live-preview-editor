import { EditorState, Annotation, Compartment, type Extension } from '@codemirror/state';
import { EditorView, keymap, drawSelection, scrollPastEnd } from '@codemirror/view';
import { defaultKeymap, indentWithTab } from '@codemirror/commands';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import {
	search,
	closeSearchPanel,
	searchKeymap,
	findNext,
	findPrevious,
	selectNextOccurrence,
} from '@codemirror/search';
import { markdown } from '@codemirror/lang-markdown';
import { GFM } from './gfmTableFix';
import { livePreviewPlugin, createLinkClickHandler, setImageBaseUri, commitActiveTableCell } from './livePreviewPlugin';
import { codeHighlightExtension, setCodeTokens } from './codeHighlightPlugin';
import { blockDecorationsField } from './blockDecorations';
import { detectFrontmatter } from './frontmatterWidget';
import { headingSpaceInputHandler } from './headingSpacePlugin';
import { backtickInputHandler } from './backtickPairPlugin';
import { headingFoldExtension } from './headingFold';
import { outlineTrackingExtension } from './outlineTracking';
import { backspaceBelowTable } from './tableBoundary';
import { codeScrollExtension } from './codeScroll';
import { toggleEmphasisCommand } from './emphasisShortcuts';
import { createImagePasteHandler } from './imagePasteHandler';
import { postToHost, onHostMessage } from './vscodeApi';
import { setDrawioFilePoster, handleDrawioFileMessage, clearDrawioFileCache } from './drawioFileClient';
import {
	searchRevealExtension,
	markingSearchSelection,
	openSearchPanelFocused,
} from './searchReveal';
import { t } from '../shared/i18n';
import { adaptMarkdownCss, transformSelectorList } from '../shared/cssAdapter';
import { EditSync } from './editSync';
import { tableHistoryRequest } from './tableCellEditor';
import { sourceLineNumbers } from './sourceLineNumbers';

const remoteChange = Annotation.define<boolean>();
const lineNumberConfig = new Compartment();
const FLUSH_DEBOUNCE_MS = 250;

let view: EditorView | undefined;
const styleSample = document.body.hasAttribute('data-mlp-style-sample');
let highlightedRule: string | null = null;
const editSync = new EditSync(postToHost);
let flushTimer: ReturnType<typeof setTimeout> | undefined;

function flush() {
	flushTimer = undefined;
	editSync.flush();
}

function scheduleFlush() {
	if (flushTimer) clearTimeout(flushTimer);
	flushTimer = setTimeout(flush, FLUSH_DEBOUNCE_MS);
}

function flushNow() {
	if (flushTimer) {
		clearTimeout(flushTimer);
		flushTimer = undefined;
	}
	flush();
}

// Capture Save before VS Code forwards the shortcut to its native command.
// This also handles focus inside a cell editor or on a rendered cell.
window.addEventListener('keydown', (event) => {
	if (styleSample || !view || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 's') return;
	event.preventDefault();
	event.stopImmediatePropagation();
	commitActiveTableCell(view);
	editSync.requestAction('save');
}, { capture: true });

function applyUserCss(css: string) {
	let styleEl = document.getElementById('mlp-user-css') as HTMLStyleElement | null;
	if (!styleEl) {
		styleEl = document.createElement('style');
		styleEl.id = 'mlp-user-css';
		document.head.appendChild(styleEl);
	}
	styleEl.textContent = adaptMarkdownCss(css);
}

function highlightStyleRule() {
	if (!view) return;
	const root = view.dom;
	root.querySelectorAll('.mlp-style-highlight').forEach(el => el.classList.remove('mlp-style-highlight'));
	if (!highlightedRule || highlightedRule.startsWith('@')) return;
	let matches: NodeListOf<Element>;
	try {
		matches = root.querySelectorAll(transformSelectorList(highlightedRule));
	} catch {
		return; // The rule may be incomplete while the user types.
	}
	matches.forEach(el => el.classList.add('mlp-style-highlight'));
}

function createExtensions(showLineNumbers: boolean): Extension[] {
	const markdownSupport = markdown({ extensions: GFM });
	return [
		markdownSupport,
		styleSample ? [
			EditorState.readOnly.of(true),
			EditorView.editable.of(false),
			EditorState.changeFilter.of(transaction => !transaction.docChanged),
			EditorView.updateListener.of(update => {
				if (highlightedRule && update.viewportChanged) highlightStyleRule();
			}),
		] : [],
		lineNumberConfig.of(showLineNumbers ? sourceLineNumbers : []),
		// Extend closeBrackets' default pair set (`( [ { ' "`) with the emphasis
		// marks so `*bold/italic*` and `_italic_` also auto-pair and wrap a
		// selection when typed — the same mechanism VS Code and most editors use
		// for quotes. Backtick is deliberately left out here: it's handled by its
		// own `backtickInputHandler` below (see that file for why).
		markdownSupport.language.data.of({ closeBrackets: { brackets: ['(', '[', '{', "'", '"', '*', '_'] } }),
		closeBrackets(),
		headingSpaceInputHandler,
		backtickInputHandler,
		headingFoldExtension,
		outlineTrackingExtension((outline) => postToHost({ type: 'outlineChanged', ...outline })),
		livePreviewPlugin,
		blockDecorationsField,
		codeScrollExtension,
		codeHighlightExtension,
		tableHistoryRequest.of(type => { flushNow(); editSync.requestAction(type); }),
		createLinkClickHandler((href) => postToHost({ type: 'openLink', href })),
		createImagePasteHandler((atPos, mimeType, dataBase64, needsOwnParagraph) =>
			postToHost({ type: 'pasteImage', atPos, mimeType, dataBase64, needsOwnParagraph }),
		),
		// Without this a state keeps only one selection range, so Mod-d's
		// multi-cursor search silently collapses to a single cursor — and the
		// multiple-cursor behaviour Ctrl+B/Ctrl+I already document never had a way
		// to arise. `drawSelection` renders the extra carets, which the browser's
		// native selection cannot show.
		EditorState.allowMultipleSelections.of(true),
		drawSelection(),
		// Search matches the raw Markdown, which is what the file actually holds —
		// so `](url)` and a table's pipes are findable even while the preview
		// hides them. `searchRevealExtension` is what makes a match inside hidden
		// syntax actually show itself; see that file.
		search({ top: true }),
		searchRevealExtension,
		// The panel builds its own labels, so they are localized through
		// CodeMirror's phrases facet rather than by rendering them ourselves.
		EditorState.phrases.of({
			Find: t('search.find'),
			Replace: t('search.replace'),
			next: t('search.next'),
			previous: t('search.previous'),
			all: t('search.all'),
			'match case': t('search.matchCase'),
			regexp: t('search.regexp'),
			'by word': t('search.byWord'),
			replace: t('search.replaceButton'),
			'replace all': t('search.replaceAll'),
			close: t('search.close'),
			'current match': t('search.currentMatch'),
			'Go to line': t('search.gotoLine'),
			go: t('search.go'),
			'on line': t('search.onLine'),
		}),
		keymap.of([
			{ key: 'Backspace', run: backspaceBelowTable },
			...closeBracketsKeymap,
			// Bound ahead of the defaults below so Mod-f reaches the panel rather
			// than any other handler, and so each jump can mark its selection as a
			// search match. Replace has no default binding in searchKeymap; VS Code
			// puts it on Mod-Alt-f, and the panel carries both fields either way.
			{ key: 'Mod-f', run: openSearchPanelFocused },
			{ key: 'Mod-Alt-f', run: openSearchPanelFocused },
			{ key: 'F3', run: markingSearchSelection(findNext), shift: markingSearchSelection(findPrevious) },
			{ key: 'Mod-g', run: markingSearchSelection(findNext), shift: markingSearchSelection(findPrevious) },
			{ key: 'Mod-d', run: markingSearchSelection(selectNextOccurrence) },
			// Escape closes the panel; it must not swallow the key when no panel is
			// open, so `closeSearchPanel`'s own false return is passed through.
			{ key: 'Escape', run: closeSearchPanel },
			// While focus is inside the panel the editor's own keymap never sees the
			// key: the panel routes what it receives through the "search-panel"
			// scope, which only these bindings serve. Without them Escape did
			// nothing once the field had focus.
			...searchKeymap.filter((binding) => binding.key === 'Escape'),
			// Flush any not-yet-sent keystrokes before asking the host to undo/redo —
			// otherwise the host's document is missing the latest edits when it acts,
			// undoing the wrong change and leaving the webview's local text duplicated
			// relative to what ends up in the file.
			{ key: 'Mod-z', run: () => { editSync.requestAction('undo'); return true; } },
			{ key: 'Mod-y', run: () => { editSync.requestAction('redo'); return true; } },
			{ key: 'Mod-Shift-z', run: () => { editSync.requestAction('redo'); return true; } },
			{ key: 'Mod-b', run: toggleEmphasisCommand('**') },
			{ key: 'Mod-i', run: toggleEmphasisCommand('*') },
			indentWithTab,
			...defaultKeymap,
		]),
		EditorView.updateListener.of((update) => {
			if (!update.docChanged) return;
			const isRemote = update.transactions.some((tr) => tr.annotation(remoteChange));
			if (isRemote) return;
			editSync.add(update.changes);
			scheduleFlush();
		}),
		EditorView.domEventHandlers({
			blur: () => flushNow(),
		}),
		EditorView.lineWrapping,
		// Let outline navigation align even the final heading with the top edge.
		...(styleSample ? [] : [scrollPastEnd()]),
	];
}

// A fresh EditorState's selection defaults to position 0 — i.e. line 1 — which
// is exactly where a leading frontmatter block's own range starts. Left as-is,
// `cursorTouchesRange` would read that default as "the cursor is touching the
// frontmatter block" and keep it as raw source on every load, never rendering
// the table until the user happened to move the cursor away first. Placing the
// initial selection just past the block (only when one is actually present)
// avoids that without touching the general cursor-reveals-source behavior.
// `fm.to` is the *end of the closing "---" line itself* (correct for the
// decoration range), so it's still on that line — the anchor must go one
// further, past its line break, to actually land outside the block.
function initialStateFor(text: string, showLineNumbers: boolean): EditorState {
	const state = EditorState.create({ doc: text, extensions: createExtensions(showLineNumbers) });
	const fm = detectFrontmatter(state);
	if (!fm) return state;
	const anchor = Math.min(fm.to + 1, state.doc.length);
	return state.update({ selection: { anchor } }).state;
}

function resetView(text: string, showLineNumbers: boolean) {
	const state = initialStateFor(text, showLineNumbers);
	if (!view) {
		view = new EditorView({ state, parent: document.getElementById('mlp-root')! });
		return;
	}
	if (flushTimer) {
		clearTimeout(flushTimer);
		flushTimer = undefined;
	}
	view.setState(state);
}

// The drawio file client cannot reach the host on its own (it is imported by
// widget code that has no business acquiring the VS Code API); hand it the
// poster this module already owns.
setDrawioFilePoster((message) => postToHost(message as Parameters<typeof postToHost>[0]));

onHostMessage((message) => {
	// `drawioFile` replies are routed to whichever widget requested them, not
	// handled by the switch below.
	if (handleDrawioFileMessage(message)) return;
	switch (message.type) {
		case 'init':
			editSync.reset(message.version);
			setImageBaseUri(message.baseUri);
			applyUserCss(message.css);
			// A re-init means a different document (or the same one reloaded), so
			// files read for the previous one must not be served from cache.
			clearDrawioFileCache();
			resetView(message.text, message.lineNumbers);
			break;
		case 'ackEdit':
			editSync.acknowledge(message.version);
			break;
		case 'actionDone':
			editSync.actionDone(message.version);
			break;
		case 'externalUpdate': {
			if (!view) return;
			view.dispatch({
				changes: editSync.receive(message.changes, message.version, view.state.doc.length),
				annotations: remoteChange.of(true),
			});
			break;
		}
		case 'codeTokens':
			view?.dispatch({ effects: setCodeTokens.of(message.blocks), annotations: remoteChange.of(true) });
			break;
		case 'applyCss':
			applyUserCss(message.css);
			break;
		case 'highlightStyleRule':
			if (styleSample) {
				highlightedRule = message.selector;
				highlightStyleRule();
			}
			break;
		case 'setLineNumbers':
			if (view && (lineNumberConfig.get(view.state) === sourceLineNumbers) !== message.enabled) {
				view.dispatch({ effects: lineNumberConfig.reconfigure(message.enabled ? sourceLineNumbers : []) });
			}
			break;
		case 'jumpToLine': {
			if (!view) return;
			const { doc } = view.state;
			if (message.line < 1 || message.line > doc.lines) return;
			const pos = doc.line(message.line).from;
			view.dispatch({
				selection: { anchor: pos },
				effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 16 }),
			});
			view.focus();
			break;
		}
		case 'setCursor': {
			if (!view) return;
			const pos = Math.max(0, Math.min(message.pos, view.state.doc.length));
			view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
			break;
		}
	}
});

postToHost({ type: 'ready' });
