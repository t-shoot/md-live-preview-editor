import * as vscode from 'vscode';
import type { DocumentOutline, EditorToHostMessage, HostToEditorMessage, TextChange } from '../shared/messages';
import { extractHeadings } from '../shared/headings';
import { pickCodeTheme, tokenizeDocument } from './shikiHost';
import { extensionForMimeType, generateImageFileName } from '../shared/imageAssets';
import { resolveLinkTarget } from '../shared/linkTarget';
import { isPathInside } from '../shared/pathContainment';
import { positionAtEditorOffset } from './documentOffsets';

/**
 * Largest `.drawio` file that will be read and parsed.
 *
 * A hand-drawn diagram is a few hundred kilobytes at most; well past that the
 * file is either machine-generated or not a diagram, and parsing it would lock
 * up the webview's single thread with nothing useful to show at the end.
 */
const MAX_DRAWIO_BYTES = 5 * 1024 * 1024;

/**
 * Whether `target` sits inside the `dir` tree.
 *
 * Compared over `fsPath` rather than the URI string so that percent-encoding
 * differences (a space as `%20` on one side and a literal space on the other)
 * cannot make an inside path look outside. Case-insensitivity follows the
 * platform: only Windows treats `C:\Notes` and `c:\notes` as one folder.
 */
function isInside(dir: vscode.Uri, target: vscode.Uri): boolean {
	if (dir.scheme !== target.scheme || dir.authority !== target.authority) return false;
	return isPathInside(dir.fsPath, target.fsPath, process.platform === 'win32');
}

const REHIGHLIGHT_DEBOUNCE_MS = 150;

/**
 * Owns the sync relationship between one vscode.TextDocument and one webview panel
 * showing it. All edits from the webview are applied via WorkspaceEdit so that
 * VS Code's native undo/redo stack stays the single source of truth (CM6's own
 * history extension is intentionally not used in the webview).
 */
export class DocumentSyncSession {
	private disposables: vscode.Disposable[] = [];
	private lastAppliedVersion: number;
	private lastEol: vscode.EndOfLine;
	// True for the entire span of an applyEdit() call, including the synchronous
	// onDidChangeTextDocument dispatch that happens *inside* workspace.applyEdit()
	// before its promise resolves. Without this, handleDocumentChanged sees that
	// echo before lastAppliedVersion has been bumped and mistakes our own edit for
	// an external one, re-sending it to the webview on top of text that already
	// has it — corrupting later offset math and losing/duplicating characters.
	private applyingLocalEdit = false;
	private rehighlightTimer: ReturnType<typeof setTimeout> | undefined;
	// Serializes 'edit' messages so a fast second edit can't race the first one's
	// applyEdit(): without this, its baseVersion check could run before the prior
	// edit has actually bumped document.version, defeating the staleness guard.
	private editQueue: Promise<void> = Promise.resolve();
	private outline: DocumentOutline | undefined;

	constructor(
		private readonly document: vscode.TextDocument,
		private readonly webviewPanel: vscode.WebviewPanel,
		private readonly getCss: () => string,
		private readonly getLineNumbers: () => boolean,
		private readonly onOutlineChanged: () => void = () => {},
	) {
		this.lastAppliedVersion = document.version;
		this.lastEol = document.eol;

		this.disposables.push(
			webviewPanel.webview.onDidReceiveMessage((message: EditorToHostMessage) => this.handleMessage(message)),
		);

		this.disposables.push(
			vscode.workspace.onDidChangeTextDocument((event) => {
				if (event.document.uri.toString() === document.uri.toString()) {
					this.handleDocumentChanged(event);
				}
			}),
		);

		this.disposables.push(
			vscode.window.onDidChangeActiveColorTheme(() => this.scheduleRehighlight(true)),
			vscode.workspace.onDidChangeConfiguration(event => {
				if (event.affectsConfiguration('mdLivePreview.codeTheme')) this.scheduleRehighlight(true);
			}),
			webviewPanel.onDidChangeViewState(() => {
				// A hidden tab may have missed the change while its webview was suspended.
				this.notifyLineNumbersChanged();
			}),
		);
	}

	private post(message: HostToEditorMessage) {
		this.webviewPanel.webview.postMessage(message);
	}

	private handleMessage(message: EditorToHostMessage) {
		switch (message.type) {
			case 'outlineChanged':
				this.outline = { headings: message.headings, activeHeadingLine: message.activeHeadingLine };
				this.onOutlineChanged();
				break;
			case 'ready':
				this.sendInit();
				this.scheduleRehighlight(true);
				break;
			case 'edit':
				this.editQueue = this.editQueue.catch(() => undefined).then(() => this.applyEdit(message.changes, message.baseVersion));
				break;
			case 'save':
			case 'undo':
			case 'redo':
				// Save and history commands must see the edits already queued here.
				this.editQueue = this.editQueue.catch(() => undefined).then(async () => {
					try {
						if (message.type === 'save') await this.document.save();
						else await vscode.commands.executeCommand(message.type);
					} finally {
						this.post({ type: 'actionDone', version: this.document.version });
					}
				});
				break;
			case 'openLink':
				void this.openLink(message.href);
				break;
			case 'pasteImage':
				void this.handlePasteImage(message.atPos, message.mimeType, message.dataBase64, message.needsOwnParagraph);
				break;
			case 'readDrawioFile':
				void this.handleReadDrawioFile(message.requestId, message.src);
				break;
		}
	}

	/**
	 * Reads a `.drawio` file referenced from the document and sends its text back.
	 *
	 * The webview cannot touch the filesystem, and an `<img>` cannot render
	 * mxGraph XML, so a `![](diagram.drawio)` reference has to come through here.
	 *
	 * The path is confined to the document's own folder tree. `src` comes
	 * straight out of the Markdown, so it can say `../../../../etc/passwd`, and
	 * this handler would otherwise happily read it and hand the contents to the
	 * webview — turning "open a Markdown file someone sent you" into an arbitrary
	 * file read. Resolving first and then checking that the result is still under
	 * the document's directory is what closes that, and it is done on the
	 * resolved path because `..` segments only cancel out after resolution.
	 */
	private async handleReadDrawioFile(requestId: number, src: string): Promise<void> {
		const reply = (payload: { text?: string; error?: string }) => {
			void this.webviewPanel.webview.postMessage({ type: 'drawioFile', requestId, ...payload });
		};

		const target = resolveLinkTarget(src);
		if (target.kind !== 'relative') {
			// A remote diagram would mean the webview fetching over the network on
			// behalf of a file the user merely opened; only local files are read.
			reply({ error: vscode.l10n.t('Only local .drawio files can be shown.') });
			return;
		}

		const docDir = vscode.Uri.joinPath(this.document.uri, '..');
		const uri = vscode.Uri.joinPath(docDir, target.path);
		if (!isInside(docDir, uri)) {
			reply({ error: vscode.l10n.t('Files outside the document folder cannot be read.') });
			return;
		}

		try {
			const bytes = await vscode.workspace.fs.readFile(uri);
			// Guard against a file large enough to lock up the webview's parser. A
			// hand-drawn diagram is a few hundred kilobytes at most; well past that
			// is either machine-generated or not a diagram at all.
			if (bytes.byteLength > MAX_DRAWIO_BYTES) {
				reply({ error: vscode.l10n.t('The file is too large (over 5MB).') });
				return;
			}
			reply({ text: new TextDecoder('utf-8').decode(bytes) });
		} catch {
			reply({ error: vscode.l10n.t('Cannot read the file: {0}', target.path) });
		}
	}

	/**
	 * Follows a link from the preview.
	 *
	 * `openExternal(Uri.parse(href))` was used for every link, which is right
	 * only for one that already carries a scheme. A relative link — `./notes.md`,
	 * `../img/a.png`, or a bare `notes.md`, the common case in a Markdown file —
	 * parses into a scheme-less URI that resolves against nothing, and the shell
	 * was handed a path it could not find ("0x2"). Those are resolved against the
	 * document's own folder instead, and opened in the editor rather than the
	 * shell, which is what following a link between notes should do.
	 */
	private async openLink(href: string): Promise<void> {
		const target = resolveLinkTarget(href);
		if (target.kind === 'ignore') return;
		if (target.kind === 'external') {
			await vscode.env.openExternal(vscode.Uri.parse(target.href));
			return;
		}

		const docDir = vscode.Uri.joinPath(this.document.uri, '..');
		const uri = vscode.Uri.joinPath(docDir, target.path);
		try {
			// Confirm it exists before opening. `vscode.open` on a missing file
			// raises its own OS-level error dialog, which is the very thing being
			// fixed here; a message naming the path is more use than "0x2".
			await vscode.workspace.fs.stat(uri);
		} catch {
			void vscode.window.showWarningMessage(vscode.l10n.t('Link target not found: {0}', target.path));
			return;
		}
		try {
			await vscode.commands.executeCommand('vscode.open', uri);
		} catch {
			// Not something the editor can display (a PDF, an archive, an
			// executable): let the OS decide what to do with it.
			await vscode.env.openExternal(uri);
		}
	}

	/**
	 * Saves a pasted/dropped image under an `assets/` folder beside the
	 * document and inserts a Markdown image link at `atPos`. This edit
	 * originates on the host (the final relative path is only known after
	 * writing the file), unlike every other edit in this class — so it is
	 * applied as a plain `vscode.WorkspaceEdit` (not via `applyEdit()`) and
	 * deliberately does *not* set `applyingLocalEdit`, letting the existing
	 * `handleDocumentChanged` → `externalUpdate` path deliver it to the
	 * webview exactly as if it were an edit from another tab.
	 */
	private async handlePasteImage(
		atPos: number,
		mimeType: string,
		dataBase64: string,
		needsOwnParagraph: boolean,
	): Promise<void> {
		const ext = extensionForMimeType(mimeType);
		if (!ext) return; // unrecognized type — ignore rather than save a file with an unknown format

		const docDir = vscode.Uri.joinPath(this.document.uri, '..');
		const assetsDir = vscode.Uri.joinPath(docDir, 'assets');
		await vscode.workspace.fs.createDirectory(assetsDir);

		let existingNames: string[];
		try {
			existingNames = (await vscode.workspace.fs.readDirectory(assetsDir)).map(([name]) => name);
		} catch {
			existingNames = [];
		}
		const fileName = generateImageFileName(new Set(existingNames), Date.now(), ext);
		const fileUri = vscode.Uri.joinPath(assetsDir, fileName);
		await vscode.workspace.fs.writeFile(fileUri, Buffer.from(dataBase64, 'base64'));

		// `atPos` was relocated to just after a table (see `escapeTable` in
		// imagePasteHandler.ts) when the cursor was inside one — a leading
		// blank line separates the image into its own paragraph instead of
		// running it straight onto the table's last line.
		const insertText = needsOwnParagraph ? `\n\n![](assets/${fileName})` : `![](assets/${fileName})`;
		const position = positionAtEditorOffset(this.document, atPos);
		const edit = new vscode.WorkspaceEdit();
		edit.insert(this.document.uri, position, insertText);
		await vscode.workspace.applyEdit(edit);

		this.post({ type: 'setCursor', pos: atPos + insertText.length });
	}

	private sendInit() {
		const docDir = vscode.Uri.joinPath(this.document.uri, '..');
		this.post({
			type: 'init',
			text: this.document.getText().replace(/\r\n/g, '\n'),
			version: this.document.version,
			css: this.getCss(),
			codeTheme: pickCodeTheme(),
			lineNumbers: this.getLineNumbers(),
			baseUri: `${this.webviewPanel.webview.asWebviewUri(docDir).toString()}/`,
		});
		this.lastAppliedVersion = this.document.version;
	}

	private async applyEdit(changes: TextChange[], baseVersion: number) {
		if (baseVersion !== this.document.version) {
			// Webview's batch was computed against a document snapshot that has since
			// moved on (e.g. an external edit landed concurrently). Rather than risk
			// corrupting the file with stale offsets, discard the batch and force a
			// full resync; the user may lose only the last, still-unacknowledged burst
			// of local keystrokes in this rare race.
			this.sendInit();
			return;
		}
		if (changes.length === 0) {
			return;
		}

		const edit = new vscode.WorkspaceEdit();
		for (const change of changes) {
			edit.replace(
				this.document.uri,
				new vscode.Range(positionAtEditorOffset(this.document, change.from), positionAtEditorOffset(this.document, change.to)),
				change.insert,
			);
		}

		this.applyingLocalEdit = true;
		try {
			await vscode.workspace.applyEdit(edit);
		} finally {
			this.applyingLocalEdit = false;
		}
		this.lastAppliedVersion = this.document.version;
		this.post({ type: 'ackEdit', version: this.document.version });
		this.scheduleRehighlight();
	}

	private handleDocumentChanged(event: vscode.TextDocumentChangeEvent) {
		// VS Code reports ranges in the document *before* the change.
		const extra = this.lastEol === vscode.EndOfLine.CRLF ? 1 : 0;
		this.lastEol = event.document.eol;
		if (this.applyingLocalEdit) {
			// Echo of the edit applyEdit() is in the middle of making; the webview
			// already reflects it locally, so there is nothing to forward. Still
			// track the version so a later genuine external edit compares correctly.
			this.lastAppliedVersion = event.document.version;
			return;
		}
		if (event.document.version <= this.lastAppliedVersion) {
			// This change is the echo of an edit we just applied ourselves; the
			// webview already reflects it locally, so there is nothing to forward.
			return;
		}
		this.lastAppliedVersion = event.document.version;
		const changes: TextChange[] = event.contentChanges.map((c) => ({
			from: c.rangeOffset - c.range.start.line * extra,
			to: c.rangeOffset + c.rangeLength - c.range.end.line * extra,
			insert: c.text.replace(/\r\n/g, '\n'),
		}));
		this.post({ type: 'externalUpdate', changes, version: event.document.version });
		this.scheduleRehighlight();
	}

	private scheduleRehighlight(immediate = false) {
		if (this.rehighlightTimer) {
			clearTimeout(this.rehighlightTimer);
			this.rehighlightTimer = undefined;
		}
		const run = () => {
			this.rehighlightTimer = undefined;
			void tokenizeDocument(this.document).then((blocks) => {
				this.post({ type: 'codeTokens', blocks });
			});
		};
		if (immediate) {
			run();
		} else {
			this.rehighlightTimer = setTimeout(run, REHIGHLIGHT_DEBOUNCE_MS);
		}
	}

	notifyCssChanged() {
		this.post({ type: 'applyCss', css: this.getCss() });
	}

	notifyLineNumbersChanged(): void {
		if (this.webviewPanel.visible) {
			this.post({ type: 'setLineNumbers', enabled: this.getLineNumbers() });
		}
	}

	getDocument(): vscode.TextDocument {
		return this.document;
	}

	getOutline(): DocumentOutline {
		return this.outline ?? { headings: extractHeadings(this.document.getText()), activeHeadingLine: null };
	}

	get isActive(): boolean {
		return this.webviewPanel.active;
	}

	jumpToLine(line: number): void {
		this.post({ type: 'jumpToLine', line });
	}

	dispose() {
		if (this.rehighlightTimer) {
			clearTimeout(this.rehighlightTimer);
		}
		this.disposables.forEach((d) => d.dispose());
	}
}
