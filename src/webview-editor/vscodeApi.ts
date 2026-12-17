import type { EditorToHostMessage, HostToEditorMessage } from '../shared/messages';

interface VsCodeApi {
	postMessage(message: unknown): void;
	getState(): unknown;
	setState(state: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

const thumbnail = (window as Window & { mlpThumbnail?: boolean }).mlpThumbnail;
const api = thumbnail ? undefined : acquireVsCodeApi();

export function postToHost(message: EditorToHostMessage): void {
	api?.postMessage(message);
}

export function onHostMessage(handler: (message: HostToEditorMessage) => void): void {
	window.addEventListener('message', (event: MessageEvent<HostToEditorMessage>) => {
		if (thumbnail && event.source !== window.parent) return;
		handler(event.data);
	});
}
