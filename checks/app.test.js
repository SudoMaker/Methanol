import test from 'node:test'
import assert from 'node:assert/strict'
import '../src/register-loader.js'
import { articleFile } from '../src/base.js'
import { decodeArticle, expandArticle } from '../src/client/article.js'

const { createAppRenderer, prepareArticle, encodeArticle } = await import('../src/html/app.js')
const { createRewriteResources } = await import('../src/html/worker-html.js')

test('app aliases resolve only published articles within the base', () => {
	const files = new Set(['/docs/index.html', '/docs/ui/index.html', '/docs/ref.1.html', '/docs/intro.html'])
	const lookup = path => articleFile(path, file => files.has(file))
	for (const path of ['/docs', '/docs/', '/docs/index', '/docs/index.html']) assert.equal(lookup(path), '/docs/index.html')
	for (const path of ['/docs/ui', '/docs/ui/', '/docs/ui/index.html']) assert.equal(lookup(path), '/docs/ui/index.html')
	assert.equal(lookup('/docs/ref.1'), '/docs/ref.1.html')
	assert.equal(lookup('/docs/intro.html'), '/docs/intro.html')
	for (const path of ['/ui', '/docs/intro/', '/docs/ui.html', '/docs/logo.svg', '/docs/file.html.bin']) {
		assert.equal(lookup(path), undefined)
	}
})

const resources = createRewriteResources({
	entry: { file: 'assets/app.js', css: ['assets/app.css'] },
	'icon.svg': { file: 'assets/icon.svg' }
}, { entryModules: [{ kind: 'script', publicPath: '/inject.js', manifestKey: 'entry' }] })

test('app splits nodes before serialization, orders outlets by position and shares one rewritten layout', async () => {
	const layouts = new Map()
	for (const title of ['First', '文章']) {
		const { renderer: { c }, split } = createAppRenderer()
		const rail = c('aside', { 'data-methanol-outlet': '' }, 'Contents')
		const main = c('main', { 'data-methanol-outlet': '', 'data-pagefind-body': '' },
			c('h1', null, title), c('img', { src: '/icon.svg' }),
			c('script', { type: 'application/json', 'data-rfrm': '' }, '[]'))
		const head = c('head', null,
			c('title', null, title),
			c('meta', { name: 'methanol-navigation', content: 'app' }),
			c('meta', { name: 'methanol-page', content: '/intro.js' }),
			c('script', { type: 'module', src: '/inject.js' }))
		const source = split(c('html', { lang: 'zh-Hans' }, head,
			c('body', null, c('nav', { 'data-methanol-persist': 'tree' }, 'Links'), main, rail)))
		assert.ok(!source.layout.includes(title))
		assert.ok(source.parts.every(part => !part.includes('<html')))
		const entry = await prepareArticle(source, '/intro')
		assert.equal(entry.scan.pageScript, '/intro.js')
		assert.deepEqual(entry.scan.scripts, ['/inject.js'])
		assert.deepEqual(entry.scan.assets, ['/icon.svg'])
		const bytes = encodeArticle(entry, resources, layouts)
		const article = JSON.parse(await decodeArticle(new Response(bytes)))
		const [metadata, body, toc] = article.parts
		assert.ok(metadata.includes('/assets/app.js') && metadata.includes('/assets/app.css'))
		assert.ok(body.startsWith('<main') && body.includes('/assets/icon.svg') && body.includes('data-rfrm'))
		assert.ok(toc.startsWith('<aside'))
		const markup = await expandArticle(article, '', file => layouts.get(file))
		assert.equal(markup, '<html lang="zh-Hans">' + metadata + '<body><nav data-methanol-persist="tree">Links</nav>' + body + toc + '</body></html>')
	}
	assert.equal(layouts.size, 1)
})

test('app pages without explicit outlets carry a separate body, including landing-page attributes', async () => {
	const { renderer: { c }, split } = createAppRenderer()
	const source = split(c('html', null,
		c('head', null, c('meta', { name: 'methanol-navigation', content: 'app' })),
		c('body', { class: 'home' }, 'Home')))
	const entry = await prepareArticle(source, '/')
	const bytes = encodeArticle(entry, resources, new Map())
	const article = JSON.parse(await decodeArticle(new Response(bytes)))
	assert.equal(article.fullBody, true)
	assert.equal(article.parts[1], '<body class="home">Home</body>')
})

test('app refuses ambiguous ownership before detaching an outlet', () => {
	const { renderer: { c }, split } = createAppRenderer()
	const root = c('html', null, c('head'), c('body', null,
		c('nav', { 'data-methanol-persist': 'sidebar' }, c('main', { 'data-methanol-outlet': true }))))
	assert.throws(() => split(root), /disjoint/)
})

test('unretained client controls require replacing the body alongside the article', () => {
	for (const retained of [true, false]) {
		const { renderer: { c }, split } = createAppRenderer()
		const header = c('header', { 'data-methanol-persist': retained ? 'header' : null },
			c('script', { 'data-rfrm': '', type: 'application/json' }, '[]'))
		const root = c('html', null, c('head'), c('body', null, header, c('main', { 'data-methanol-outlet': '' })))
		const source = split(root)
		assert.equal(source.fullBody, !retained)
		assert.equal(source.parts[1].includes('<header'), !retained)
	}
})

test('app builds reject base tags and scripts that cannot run in a shared shell', async () => {
	const head = '<head><meta name="methanol-navigation" content="app"></head>'
	const layout = '<html></html>'
	await assert.rejects(prepareArticle({ layout, parts: [head, '<body><script>alert(1)</script></body>'] }, '/'), /page script/)
	await assert.rejects(prepareArticle({ layout, parts: [head, '<body><base href="/"></body>'] }, '/'), /withBase/)
})
