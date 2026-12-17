import type { HeadingItem } from './headings';

/** Webview offsets count line breaks as one character in either file format. */
export interface TextChange {
	from: number;
	to: number;
	insert: string;
}

export type DocumentAction = 'save' | 'undo' | 'redo';

/** Both fields describe the same editor snapshot, including unflushed edits. */
export interface DocumentOutline {
	headings: HeadingItem[];
	activeHeadingLine: number | null;
}

export interface CodeToken {
	from: number;
	to: number;
	style: string;
}

export interface CodeBlockTokens {
	from: number;
	to: number;
	tokens: CodeToken[];
}

export type HostToEditorMessage =
	// `baseUri` is the webview-loadable URI (with a trailing slash) of the
	// folder containing the document, used to resolve relative image paths
	// (e.g. `assets/foo.png`) to something the webview is actually allowed to load.
	| { type: 'init'; text: string; version: number; css: string; codeTheme: string; baseUri: string; lineNumbers: boolean }
	| { type: 'externalUpdate'; changes: TextChange[]; version: number }
	| { type: 'ackEdit'; version: number }
	| { type: 'actionDone'; version: number }
	| { type: 'codeTokens'; blocks: CodeBlockTokens[] }
	| { type: 'applyCss'; css: string }
	| { type: 'highlightStyleRule'; selector: string | null }
	| { type: 'setLineNumbers'; enabled: boolean }
	| { type: 'jumpToLine'; line: number }
	// Reply to `readDrawioFile`. `text` is the file's contents, or `error` says
	// why it could not be read; exactly one of the two is set. `requestId`
	// matches the reply to the widget that asked, since several diagrams in one
	// document can have requests in flight at the same time.
	| { type: 'drawioFile'; requestId: number; text?: string; error?: string }
	| { type: 'setCursor'; pos: number };

export type EditorToHostMessage =
	| { type: 'ready' }
	| ({ type: 'outlineChanged' } & DocumentOutline)
	| { type: 'edit'; baseVersion: number; changes: TextChange[] }
	| { type: DocumentAction }
	| { type: 'openLink'; href: string }
	| { type: 'pasteImage'; atPos: number; mimeType: string; dataBase64: string; needsOwnParagraph: boolean }
	// A `![](diagram.drawio)` reference: the webview cannot read workspace files
	// itself, and an <img> cannot render mxGraph XML, so the host reads the file
	// and sends its text back for the widget to parse. `src` is the raw, relative
	// path exactly as written in the Markdown; the host resolves it.
	| { type: 'readDrawioFile'; requestId: number; src: string };

export interface StyleEntry {
	id: string;
	name: string;
	enabled: boolean;
	/** Raw CSS content, used by the sidebar to render a live preview thumbnail. */
	css: string;
}

/** The extension settings the sidebar surfaces and can change. */
export interface SidebarSettings {
	defaultEditor: string;
	codeTheme: string;
	lineNumbers: boolean;
}

export type HostToSidebarMessage = {
	type: 'init';
	styles: StyleEntry[];
	settings: SidebarSettings;
	sample: { text: string; blocks: CodeBlockTokens[] };
};

export type SidebarToHostMessage =
	| { type: 'ready' }
	| { type: 'toggle'; id: string; enabled: boolean }
	| { type: 'newStyle' }
	| { type: 'openStyle'; id: string }
	| { type: 'duplicateStyle'; id: string }
	| { type: 'renameStyle'; id: string }
	| { type: 'deleteStyle'; id: string }
	| { type: 'setSetting'; key: 'defaultEditor' | 'codeTheme'; value: string }
	| { type: 'setLineNumbers'; enabled: boolean };

// Outline (heading list) sidebar view.
export type HostToOutlineMessage =
	| ({ type: 'update'; documentUri: string } & DocumentOutline)
	// No Markdown Live Preview panel is currently active (none open, or focus
	// moved away from any of them).
	| { type: 'noDocument' };

export type OutlineToHostMessage = { type: 'ready' } | { type: 'jumpToHeading'; line: number };
