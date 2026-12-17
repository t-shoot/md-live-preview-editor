import { catalogFor, t, type MessageKey } from './i18n';

/** The CSS editor and the theme cards show the same Markdown fixture. */
export function styleSample(locale: string): string {
	const catalog = catalogFor(locale);
	const label = (key: MessageKey) => catalog[key] ?? t(key);
	const inline = [
		`**${label('sample.bold')}**`,
		`*${label('sample.italic')}*`,
		`~~${label('sample.strike')}~~`,
		'`inline code`',
		`[${label('sample.link')}](#)`,
	];
	return [
		'',
		`# ${label('sample.h1')}`,
		'',
		label('sample.body').replace(/\{(\d+)\}/g, (match, index) => inline[Number(index)] ?? match),
		'',
		`## ${label('sample.h2')}`,
		'',
		label('sample.paragraph2'),
		'',
		`> ${label('sample.quoteLong')}`,
		`> ${label('sample.quote')}`,
		'',
		`### ${label('sample.h3')}`,
		'',
		`- ${label('sample.bullet1')}`,
		`- ${label('sample.bullet2')}`,
		`  - ${label('sample.nested')}`,
		'',
		`1. ${label('sample.ordered1')}`,
		`2. ${label('sample.ordered2')}`,
		'',
		`- [x] ${label('sample.taskDone')}`,
		`- [ ] ${label('sample.taskTodo')}`,
		'',
		`### ${label('sample.tableHeading')}`,
		'',
		`| ${label('sample.colA')} | ${label('sample.colB')} | ${label('sample.colC')} |`,
		'| --- | --- | --- |',
		`| 1 | ${label('sample.cell1')} | x |`,
		`| 2 | ${label('sample.cell2')} | y |`,
		'',
		`### ${label('sample.codeHeading')}`,
		'',
		'```javascript',
		'function greet(name) {',
		`  // ${label('sample.comment')}`,
		'  return `Hello, ${name}!`;',
		'}',
		'```',
		'',
		'---',
		'',
		label('sample.belowRule'),
	].join('\n');
}
