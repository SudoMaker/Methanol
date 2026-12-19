import test from 'node:test'
import assert from 'node:assert/strict'
import '../src/register-loader.js'

const { state } = await import('../src/state.js')
const { createPagesContextFromPages } = await import('../src/page-context.js')
const { scanRenderedHtml, createRewriteResources, rewriteHtmlContent } = await import('../src/html/worker-html.js')
const { HTMLRenderer } = await import('../src/renderer.js')

test('one shared tree per scope, with independent content and base-prefixed URLs', async t => {
	const previous = state.BUILD_BASE
	state.BUILD_BASE = '/docs/'
	t.after(() => { state.BUILD_BASE = previous })
	const ctx = createPagesContextFromPages({ pages: [] })
	let calls = 0
	const tree = Array.from({ length: 900 }, (_, i) => '<li>Page ' + i + '</li>').join('')
	const render = () => {
		calls++
		return HTMLRenderer.rawHTML(tree)
	}
	const href = await ctx.sharedMarkup(ctx.pagesTree, render)
	for (let i = 1; i < 900; i++) assert.equal(await ctx.sharedMarkup(ctx.pagesTree, render), href)
	assert.equal(calls, 1)
	assert.ok(href.startsWith('/docs/assets/navigation/'))
	assert.equal(ctx.fragments.get(href.slice('/docs/'.length)), tree)
	const other = await ctx.sharedMarkup([], () => HTMLRenderer.rawHTML('<li>次のページ</li>'))
	assert.notEqual(other, href)
	assert.equal(ctx.fragments.size, 2)
})

test('hybrid responses omit only shared contents and rewrite local assets in both versions', async () => {
	const head = '<head><meta name="methanol-navigation" content="hybrid"><meta name="methanol-page" content="/intro.ts">' +
		'<script type="module" src="/inject.js"></script></head>'
	const start = '<ul data-methanol-fragment="/tree.txt">'
	const nested = '<li><ul><li><a href="/tags?q=a&amp;b">A</a></li></ul></li>'
	const end = '</ul><main><script type="application/json" data-rfrm>["a",2,{}]</script>Content</main>'
	const input = head + start + nested + end
	const { plan, scan } = await scanRenderedHtml(input, '/intro')
	assert.equal(plan.navigation, 'hybrid')
	assert.equal(scan.pageScript, '/intro.ts')
	const resources = createRewriteResources({ entry: { file: 'assets/app.js' } }, {
		entryModules: [{ kind: 'script', publicPath: '/inject.js', manifestKey: 'entry' }]
	})
	const full = rewriteHtmlContent(input, plan, '/intro', resources)
	const compact = rewriteHtmlContent(input, plan, '/intro', resources, true)
	assert.ok(full.endsWith(start + nested + end))
	assert.ok(compact.endsWith(start + end))
	assert.ok(compact.includes('src="/assets/app.js"'))
	assert.equal(compact, full.replace(nested, ''))
})
