const esbuild = require('esbuild');

const watch = process.argv.includes('--watch');
const production = process.argv.includes('--production');

/** @type {import('esbuild').Plugin} */
const esbuildProblemMatcherPlugin = {
	name: 'esbuild-problem-matcher',
	setup(build) {
		build.onStart(() => {
			console.log('[watch] build started');
		});
		build.onEnd((result) => {
			result.errors.forEach(({ text, location }) => {
				console.error(`✘ [ERROR] ${text}`);
				if (location) {
					console.error(`    ${location.file}:${location.line}:${location.column}:`);
				}
			});
			console.log('[watch] build finished');
		});
	},
};

/** @type {import('esbuild').BuildOptions} */
const extensionConfig = {
	entryPoints: ['src/extension.ts'],
	bundle: true,
	outfile: 'dist/extension.js',
	platform: 'node',
	target: 'node18',
	format: 'cjs',
	external: ['vscode'],
	sourcemap: !production,
	minify: production,
	logLevel: 'silent',
	plugins: [esbuildProblemMatcherPlugin],
};

/** @type {import('esbuild').BuildOptions} */
const webviewEditorConfig = {
	entryPoints: ['src/webview-editor/main.ts'],
	bundle: true,
	outfile: 'dist/webview-editor.js',
	platform: 'browser',
	format: 'iife',
	target: 'es2022',
	sourcemap: !production,
	minify: production,
	// gfmTableFix identifies Lezer's default SetextHeadingParser by name.
	// Keep runtime names in release bundles as well as development bundles.
	keepNames: true,
	logLevel: 'silent',
	plugins: [esbuildProblemMatcherPlugin],
};

/**
 * Mermaid (plus its cytoscape/KaTeX dependencies) is ~2.5MB — more than half of
 * what the editor webview used to ship, parsed on every document open even for
 * Markdown containing no diagrams. It is built as its own entry point here and
 * fetched on demand by src/webview-editor/mermaidLoader.ts.
 *
 * Deliberately IIFE rather than ESM: the editor webview's CSP is
 * `script-src 'nonce-...'`, and esbuild's ESM code-splitting emits chunk
 * imports that carry no nonce, so they would be blocked. A classic script the
 * loader can stamp a nonce onto is the form that policy admits.
 */
/** @type {import('esbuild').BuildOptions} */
const webviewMermaidConfig = {
	entryPoints: ['src/webview-mermaid/main.ts'],
	bundle: true,
	outfile: 'dist/mermaid-chunk.js',
	platform: 'browser',
	format: 'iife',
	target: 'es2022',
	sourcemap: !production,
	minify: production,
	logLevel: 'silent',
	plugins: [esbuildProblemMatcherPlugin],
};

/** @type {import('esbuild').BuildOptions} */
const webviewSidebarConfig = {
	entryPoints: ['src/webview-sidebar/main.ts'],
	bundle: true,
	outfile: 'dist/webview-sidebar.js',
	platform: 'browser',
	format: 'iife',
	target: 'es2022',
	sourcemap: !production,
	minify: production,
	logLevel: 'silent',
	plugins: [esbuildProblemMatcherPlugin],
};

/** @type {import('esbuild').BuildOptions} */
const webviewOutlineConfig = {
	entryPoints: ['src/webview-outline/main.ts'],
	bundle: true,
	outfile: 'dist/webview-outline.js',
	platform: 'browser',
	format: 'iife',
	target: 'es2022',
	sourcemap: !production,
	minify: production,
	logLevel: 'silent',
	plugins: [esbuildProblemMatcherPlugin],
};

/**
 * Shiki's grammars are written to dist/langs/*.json rather than bundled, so
 * shikiHost.ts can read only the languages a document actually uses. Run before
 * the bundles so a fresh checkout never produces a dist/ without them.
 */
async function buildShikiLangs() {
	const { execFileSync } = require('node:child_process');
	execFileSync(process.execPath, ['scripts/build-shiki-langs.mjs'], { stdio: 'inherit' });
}

/**
 * draw.io's AWS stencils are converted to a path table at dist/aws4-shapes.json
 * rather than bundled into the webview: at ~2.3MB it is far larger than the
 * editor bundle itself, and a document with no AWS diagram never needs it. The
 * webview fetches it on demand, the same way the Mermaid chunk is loaded.
 */
async function buildAwsShapes() {
	const { execFileSync } = require('node:child_process');
	execFileSync(process.execPath, ['scripts/build-aws-shapes.mjs'], { stdio: 'inherit' });
}

async function main() {
	await buildShikiLangs();
	await buildAwsShapes();

	const configs = [
		extensionConfig,
		webviewEditorConfig,
		webviewMermaidConfig,
		webviewSidebarConfig,
		webviewOutlineConfig,
	];

	if (watch) {
		const contexts = await Promise.all(configs.map((cfg) => esbuild.context(cfg)));
		await Promise.all(contexts.map((ctx) => ctx.watch()));
	} else {
		await Promise.all(configs.map((cfg) => esbuild.build(cfg)));
	}
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
