import test from 'node:test'
import assert from 'node:assert/strict'
import '../src/register-loader.js'
import { createPagePayload } from '../src/html/page-payload.js'
import { decodeArticle, expandArticle } from '../src/client/article.js'

const { scanRenderedHtml, createRewriteResources, rewriteHtmlContent } = await import('../src/html/worker-html.js')

for (const mode of ['app', 'hybrid']) {
	test(`${mode} article round-trips rewritten assets, metadata and hydration markers`, async () => {
		const tree = mode === 'hybrid' ? '<li><a href="/docs/guide">Guide</a></li>' : ''
		const input = '<!doctype html><html lang="zh-Hans"><head><title>使用 🧭</title>' +
			'<script type="module" src="/inject.js"></script>' +
			`<meta name="methanol-navigation" content="${mode}" data-base="/docs/" data-route="/docs/guide"/>` +
			'<meta name="methanol-page" content="/guide.ts"></head><body>' +
			`<nav data-methanol-persist="zh"><ul data-methanol-fragment="/docs/menu.txt">${tree}</ul></nav>` +
			'<main data-methanol-outlet title="a > b"><!-- <section data-methanol-outlet> -->' +
			'<img src="/logo.svg"><script type="application/json" data-rfrm>["x",1,{}]</script></main>' +
			'<aside data-methanol-outlet>章节 &amp; links</aside></body></html>'
		const { plan } = await scanRenderedHtml(input, '/guide')
		const resources = createRewriteResources({
			entry: { file: 'assets/app.js', css: ['assets/theme.css'] },
			'logo.svg': { file: 'assets/mark.svg' }
		}, { entryModules: [{ kind: 'script', publicPath: '/inject.js', manifestKey: 'entry' }] })
		resources.basePrefix = '/docs'
		const direct = rewriteHtmlContent(input, plan, '/guide', resources)
		const compact = rewriteHtmlContent(input, plan, '/guide', resources, true)
		const fragments = new Map()
		const { html, payload } = createPagePayload(direct, compact, fragments)
		const article = JSON.parse(await decodeArticle(new Response(payload)))
		assert.equal(article.parts.length, 3)
		const [head, main, aside] = article.parts
		assert.ok(head.includes('src="/docs/assets/app.js"'))
		assert.ok(head.includes('href="/docs/assets/theme.css"'))
		assert.ok(head.includes('content="/guide.ts"'))
		assert.ok(head.includes(`data-layout="${article.layout}"`))
		assert.ok(html.includes(head))
		assert.ok(main.includes('src="/docs/assets/mark.svg"'))
		assert.ok(main.includes('data-rfrm>["x",1,{}]'))
		assert.equal(aside, '<aside data-methanol-outlet>章节 &amp; links</aside>')
		assert.ok(!article.parts.join('').includes('<nav'))
		const rebuilt = await expandArticle(article, '/docs/', path => {
			assert.equal(path, `/docs/assets/navigation/${article.layout}.json`)
			return fragments.get(path.slice('/docs/'.length))
		})
		assert.equal(html, direct.replace('<meta name="methanol-navigation"', `<meta data-layout="${article.layout}" name="methanol-navigation"`))
		assert.equal(rebuilt, tree ? html.replace(tree, '') : html)
	})
}

const head = '<head><meta name="methanol-navigation" content="app"></head>'
const outlet = '<main data-methanol-outlet>Article</main>'

test('only shared markup determines layout identity', async () => {
	const fragments = new Map()
	const encode = async html => {
		const { payload } = createPagePayload(html, html, fragments)
		return JSON.parse(await decodeArticle(new Response(payload))).layout
	}
	const html = `<html lang="en">${head}<body><nav data-methanol-persist="a"></nav>${outlet}</body></html>`
	const first = await encode(html)
	assert.equal(await encode(html.replace('<head>', '<head><title>Next</title>').replace('Article', 'Next')), first)
	assert.notEqual(await encode(html.replace('lang="en"', 'lang="ja"')), first)
	assert.notEqual(await encode(html.replace('persist="a"', 'persist="b"')), first)
	assert.equal(fragments.size, 3)
})

test('unsplittable pages retain a self-contained response', async () => {
	const fragments = new Map()
	for (const body of [
		'<main>Plain article</main>',
		`<section data-methanol-outlet>${outlet}</section>`,
		`<section data-methanol-persist="a">${outlet}</section>`,
		`<script type="module" src="/other.js"></script>${outlet}`,
		`<script type="application/json" data-rfrm>[]</script>${outlet}`,
		`<base href="/">${outlet}`,
		'<main data-methanol-outlet>Unclosed'
	]) {
		const input = `<html>${head}<body>${body}</body></html>`
		const { html, payload } = createPagePayload(input, input, fragments)
		const article = JSON.parse(await decodeArticle(new Response(payload)))
		assert.equal(html, input)
		assert.deepEqual(article, { layout: null, parts: [input] })
		assert.equal(await expandArticle(article), input)
	}
	assert.equal(fragments.size, 0)
})
