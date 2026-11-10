import { expect, it } from 'vitest';
import { cellEditorSource, cellEditorText } from './tableCellEditor';

it('turns real br tags into editable lines and leaves code and escaped tags literal', () => {
	expect(cellEditorText('a<br>b<br/>c<BR />d')).toBe('a\nb\nc\nd');
	expect(cellEditorText('<br>first<br>')).toBe('\nfirst\n');
	expect(cellEditorText('`<br>` and \\<br>')).toBe('`<br>` and \\<br>');
	expect(cellEditorSource('a\r\nb\nc')).toBe('a<br>b<br>c');
});
