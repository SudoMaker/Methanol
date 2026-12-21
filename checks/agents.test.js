import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createProcessor } from '@mdx-js/mdx'
import { visit } from 'unist-util-visit'
import '../src/register-loader.js'
import { state } from '../src/state.js'

const { createMarkdownCapture, selectMarkdownPages, writeIndexes, writeMarkdown } = await import('../src/agent-docs.js')
const { compilePageMdx, renderHtml, renderPageContent } = await import('../src/mdx.js')
const { registerSiteComponents } = await import('../src/components.js')
const { buildPagesContext } = await import('../src/pages.js')
const { applyConfig, resolveUserRsbuildConfig } = await import('../src/config.js')

test('agent indexes expose visible Markdown by section and language without leaking MDX', async t => {
	const root = await mkdtemp(resolve('checks/.agent-'))
	const pages = join(root, 'pages')
	const dist = join(root, 'output')
	const previous = { ...state }
	t.after(() => Object.assign(state, previous))
	t.after(() => rm(root, { recursive: true, force: true }))
	for (const name of ['zh', 'api', 'private', 'skipped']) await mkdir(join(pages, name), { recursive: true })
	await applyConfig({ root, distDir: dist, site: { base: '/docs/', name: 'Test [docs]' }, llms: true }, 'production')
	await resolveUserRsbuildConfig('build')
	await writeFile(join(pages, 'index.mdx'), [
		'---', 'title: Start', 'secret: do-not-publish', '---',
		'import Widget from "./do-not-publish.js"', '',
		'<Widget secret="do-not-publish">', '',
		'[API](api/ref.mdx?q=1#testing) and <a href="zh/">中文</a>.', '',
		'| Usage |', '| --- |', '| Example |', '',
		'```jsx', '<Widget />', '```', '', '</Widget>',
		'', '{frontmatter.secret}', '', '<Head><title>do-not-publish</title></Head>'
	].join('\n'))
	await writeFile(join(pages, 'api/ref.mdx'), '# Reference\n\n## Testing')
	await writeFile(join(pages, 'zh/index.mdx'), '---\nlang: 中文\nisRoot: true\n---\n# 中文')
	await writeFile(join(pages, 'zh/intro.md'), '# 好\n\n[Start](../index.mdx)')
	await writeFile(join(pages, 'other.html'), '<h1>Standalone</h1>')
	for (const [dir, flag] of [['private', 'hidden: true'], ['skipped', 'llms: false']]) {
		await writeFile(join(pages, dir, 'index.mdx'), '---\n' + flag + '\n---\n# do-not-publish')
		await writeFile(join(pages, dir, 'child.md'), '# do-not-publish')
	}
	await writeFile(join(pages, 'draft.md'), '---\ndraft: true\n---\n# do-not-publish')
	const context = await buildPagesContext()
	selectMarkdownPages(context)
	await writeIndexes(context)
	for (const page of context.pagesAll) if (page.markdown) await writeMarkdown(page, context)
	const read = file => readFile(join(dist, file), 'utf8')
	assert.deepEqual((await readdir(dist)).sort(), ['api', 'index.md', 'llms.txt', 'zh'])
	const index = await read('llms.txt')
	const links = []
	visit(createProcessor({ format: 'md' }).parse(index), 'link', node => { links.push(node.url) })
	assert.deepEqual(links, ['/docs/index.md', '/docs/api/llms.txt', '/docs/zh/llms.txt'])
	assert.match(await read('zh/llms.txt'), /中文/)
	assert.match(await read('zh/intro.md'), /\/docs\/index.md/)
	assert.match(await read('api/llms.txt'), /\/docs\/api\/ref.md/)
	const md = await read('index.md')
	assert.ok(md.startsWith('# Start'))
	assert.ok(md.includes('/docs/api/ref.md?q=1#testing'))
	assert.ok(md.includes('/docs/zh/index.md'))
	assert.ok(md.includes('```jsx\n<Widget />\n```'))
	assert.ok(md.includes('| Usage'))
	assert.doesNotMatch(md, /do-not-publish|frontmatter|<Head>/)
	await assert.rejects(writeIndexes(context), { code: 'EEXIST' })
	await assert.rejects(writeMarkdown(context.pagesByRoute.get('/'), context), { code: 'EEXIST' })
})

test('Markdown uses settled static components once and isolates explicit runtime fallbacks', async t => {
	const root = await mkdtemp(resolve('checks/.components-'))
	const previous = { ...state }
	t.after(() => Object.assign(state, previous))
	t.after(() => rm(root, { recursive: true, force: true }))
	const pages = join(root, 'pages')
	const dist = join(root, 'dist')
	const dir = join(root, 'components')
	for (const path of [pages, dir, dist]) await mkdir(path)
	await writeFile(join(dir, 'Panel.static.jsx'), `
		let runs = 0
		export default async function Panel(props, ...children) {
			await Promise.resolve()
			return <section>
				<h2>Rendered {++runs}</h2>
				<p><a href="guide.mdx#go">{props.label}</a></p>
				<div hidden>ignore-me</div><span aria-hidden="true">ignore-me</span>
				<input value="ignore-me" /><script>ignore-me</script>
				{...children}
			</section>
		}
	`)
	await writeFile(join(dir, 'Badge.static.tsx'), 'export default ({ value }: { value: string }) => <strong>{value}</strong>')
	await writeFile(join(dir, 'Demo.client.jsx'), 'export default () => <div>Live control</div>')
	await writeFile(join(pages, 'guide.mdx'), '# Guide\n\n## Go')
	await writeFile(join(pages, 'index.mdx'), [
		'export const Pair = () => [<p>First root</p>, <p>Second root</p>]', '',
		'# Start', '',
		'<Pair />', '',
		'Use <Badge value="A &amp; B" /> and <Badge value="C" />.', '',
		'<Panel label="Open" secret="ignore-me">', '',
		'Written once.', '',
		'<MarkdownFallback content="Try **offline**. See [guide](guide.mdx#go).">',
		'  <Demo private="ignore-me" />',
		'</MarkdownFallback>', '', '</Panel>', '',
		'<MarkdownFallback content={"### Steps\\n\\n- First\\n- Second"}><Demo /></MarkdownFallback>',
		'', 'Inline <MarkdownFallback content="*alternative*"><Demo /></MarkdownFallback> text.',
		'', '<Head><title>ignore-me</title></Head>', '', '{"ignore-me"}'
	].join('\n'))
	await applyConfig({ root, distDir: dist, site: { base: '/docs/' }, navigation: 'hybrid', llms: true }, 'production')
	await resolveUserRsbuildConfig('build')
	const registry = await registerSiteComponents()
	const components = { ...registry.themeComponents, ...registry.components }
	const context = await buildPagesContext()
	const page = context.pagesByRoute.get('/')
	const plain = await compilePageMdx(page, context)
	const before = await renderHtml(plain, components)
	assert.match(before, /Live control/)
	assert.doesNotMatch(before, /Try <strong>|Try \*\*|alternative|methanol-fallback/)
	selectMarkdownPages(context)
	const artifact = await compilePageMdx(page, context)
	const capture = createMarkdownCapture()
	const html = await renderHtml(artifact, components, capture)
	const rendered = capture.finish()
	assert.match(html, /Live control/)
	assert.ok(html.includes('First root') && html.includes('Second root'))
	assert.match(html, /data-rfrm/)
	assert.doesNotMatch(html, /Try \*\*|alternative|methanol-fallback/)
	await writeMarkdown(page, context, rendered)
	const md = await readFile(join(dist, 'index.md'), 'utf8')
	assert.ok(md.includes('First root\n\nSecond root'))
	assert.match(md, /Use \*\*A & B\*\* and \*\*C\*\*\./)
	assert.match(md, /## Rendered 2/)
	assert.ok(md.includes('[Open](/docs/guide.md#go)'))
	assert.equal(md.split('Written once.').length, 2)
	assert.ok(md.includes('Try **offline**. See [guide](/docs/guide.md#go).'))
	assert.match(md, /### Steps\n\n\* First\n\* Second/)
	assert.ok(md.includes('Inline *alternative* text.'))
	assert.doesNotMatch(md, /Live control|ignore-me|rfrm|methanol-fallback|<!--/)
	const feed = await renderPageContent(artifact, components)
	assert.match(feed, /Live control/)
	assert.doesNotMatch(feed, /Try \*\*|alternative|methanol-fallback/)
})

test('check returns structured source diagnostics without evaluating MDX or writing a build', async t => {
	const root = await mkdtemp(resolve('checks/.check-'))
	t.after(() => rm(root, { recursive: true, force: true }))
	const docs = join(root, 'docs')
	const pages = join(docs, 'pages')
	await mkdir(pages, { recursive: true })
	await writeFile(join(docs, 'methanol.config.mjs'), `export default () => {
		console.log('config log')
		return { site: { base: '/docs/' }, preBuild() { throw Error('Unexpected build') } }
	}`)
	const check = () => spawnSync(process.execPath, [resolve('bin/methanol.js'), 'check', '--json'], { cwd: root, encoding: 'utf8' })
	await writeFile(join(pages, 'guide.mdx'), 'export const x = (() => { throw Error("Never execute") })()\n\n# Guide\n\n## Go\n\n## Go')
	await writeFile(join(pages, 'index.mdx'), '---\r\ntitle: Start\r\n---\r\n# Start\n\n[bad](guide#missing)\n\n[no](gone)\n\n[slash](guide/?x#go)')
	const result = check()
	assert.equal(result.status, 1)
	assert.match(result.stderr, /config log/)
	const report = JSON.parse(result.stdout)
	assert.equal(report.ok, false)
	assert.deepEqual(report.diagnostics.map(d => d.code), ['missing-anchor', 'missing-page', 'trailing-slash'])
	assert.equal(report.diagnostics[0].file, 'pages/index.mdx')
	assert.equal(report.diagnostics[0].line, 6)
	assert.equal(report.diagnostics[0].column, 1)
	assert.equal(report.diagnostics[2].suggestion, '/docs/guide?x#go')
	await writeFile(join(pages, 'index.mdx'), '# OK\n\n[mdx](guide.mdx#go-1) [page](/docs/guide#go) [here](#ok) [external](https://example.org/x)\n\n`[no](gone)`')
	const ok = check()
	assert.equal(ok.status, 0, ok.stdout + ok.stderr)
	assert.deepEqual(JSON.parse(ok.stdout), { ok: true, pages: 2, diagnostics: [] })
	await writeFile(join(pages, 'index.mdx'), '# Bad\n\n<Open>')
	const failed = check()
	assert.equal(failed.status, 1)
	assert.equal(JSON.parse(failed.stdout).diagnostics[0].code, 'compile')
	await writeFile(join(pages, 'index.mdx'), '---\ntitle: One\ntitle: Two\n---\n# Invalid frontmatter')
	const invalid = check()
	assert.equal(invalid.status, 1)
	const [error] = JSON.parse(invalid.stdout).diagnostics
	assert.equal(error.code, 'frontmatter')
	assert.equal(error.file, 'pages/index.mdx')
	assert.equal(error.line, 3)
	assert.deepEqual((await readdir(pages)).sort(), ['guide.mdx', 'index.mdx'])
	assert.deepEqual((await readdir(docs)).sort(), ['methanol.config.mjs', 'pages'])
})
