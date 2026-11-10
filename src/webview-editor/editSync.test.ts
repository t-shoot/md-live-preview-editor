import { describe, expect, it } from 'vitest';
import { ChangeSet, Text } from '@codemirror/state';
import { EditSync } from './editSync';
import type { EditorToHostMessage } from '../shared/messages';

describe('edit synchronization', () => {
	it('waits for acknowledgement before sending the next batch or undo', () => {
		const sent: EditorToHostMessage[] = [];
		const sync = new EditSync(message => sent.push(message));
		sync.reset(10);
		sync.add(ChangeSet.of({ from: 1, insert: 'X' }, 3));
		sync.flush();
		sync.add(ChangeSet.of({ from: 2, insert: 'Y' }, 4));
		sync.flush();
		sync.requestAction('undo');
		expect(sent).toEqual([{ type: 'edit', baseVersion: 10, changes: [{ from: 1, to: 1, insert: 'X' }] }]);
		sync.acknowledge(11);
		expect(sent[1]).toEqual({ type: 'edit', baseVersion: 11, changes: [{ from: 2, to: 2, insert: 'Y' }] });
		sync.acknowledge(12);
		expect(sent[2]).toEqual({ type: 'undo' });
	});

	it('maps an undo over typing that has not been sent yet', () => {
		const sent: EditorToHostMessage[] = [];
		const sync = new EditSync(message => sent.push(message));
		sync.reset(1);
		// Host has abcX. The user adds Y at the start while undo is returning.
		sync.add(ChangeSet.of({ from: 0, insert: 'Y' }, 4));
		const remote = sync.receive([{ from: 3, to: 4, insert: '' }], 2, 5);
		expect(remote.apply(Text.of(['YabcX'])).toString()).toBe('Yabc');
		sync.flush();
		expect(sent).toEqual([{ type: 'edit', baseVersion: 2, changes: [{ from: 0, to: 0, insert: 'Y' }] }]);
	});

	it('holds new typing until a no-op undo has completed, then continues at the acknowledged version', () => {
		const sent: EditorToHostMessage[] = [];
		const sync = new EditSync(message => sent.push(message));
		sync.reset(4);
		sync.requestAction('undo');
		sync.add(ChangeSet.of({ from: 0, insert: 'X' }, 3));
		sync.flush();
		expect(sent).toEqual([{ type: 'undo' }]);
		sync.actionDone(4);
		expect(sent[1]).toEqual({ type: 'edit', baseVersion: 4, changes: [{ from: 0, to: 0, insert: 'X' }] });
	});

	it('maps an external change that overtakes an in-flight batch before the host resync', () => {
		const sync = new EditSync(() => {});
		sync.reset(1);
		sync.add(ChangeSet.of({ from: 0, insert: 'X' }, 3));
		sync.flush();
		sync.add(ChangeSet.of({ from: 4, insert: 'Y' }, 4));
		const remote = sync.receive([{ from: 2, to: 3, insert: '' }], 2, 5);
		expect(remote.apply(Text.of(['XabcY'])).toString()).toBe('XabY');
		sync.reset(2);
	});
});
