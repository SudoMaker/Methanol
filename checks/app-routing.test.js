import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import '../src/register-loader.js'
import { appRouteRules } from '../src/routes.js'
import { decodeArticle, expandArticle } from '../src/client/article.js'

const { createAppRenderer, prepareArticle, encodeArticle } = await import('../src/html/app.js')
const { createRewriteResources } = await import('../src/html/worker-html.js')

test('app resolves clean links from the URL and bundles only exceptions', async () => {
	const ordinary = Array.from({ length: 1800 }, (_, i) => '/docs/api/page-' + i)
	const rules = appRouteRules({
		site: { base: '/docs/' },
		pagesAll: [...ordinary, '/docs/', '/docs/文档/', '/docs/v1.2', '/docs/ui', '/docs/ui/', '/docs/start/']
			.map(routeHref => ({ routeHref })),
		htmlByRoute: new Map([['/extra/', 'extra/index.html'], ['/start', 'start.html']])
	}, ['logo.svg', 'manual.html', 'LICENSE'])

	assert.deepEqual(rules.directories, ['/docs', '/docs/%E6%96%87%E6%A1%A3'])
	assert.deepEqual(rules.dotted, ['/docs/v1.2'])
	assert.ok(!JSON.stringify(rules).includes('page-'))

	const { outputFiles } = buildSync({
		entryPoints: ['src/client/app-route.js'],
		bundle: true,
		write: false,
		format: 'esm',
		define: { __METHANOL_APP_RULES__: JSON.stringify(rules) }
	})
	const { appArticleFile } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
	for (const path of ordinary) assert.equal(appArticleFile(path), path + '.html')
	assert.equal(appArticleFile('/docs'), '/docs/index.html')
	assert.equal(appArticleFile('/docs/'), '/docs/index.html')
	assert.equal(appArticleFile('/docs/%E6%96%87%E6%A1%A3'), '/docs/%E6%96%87%E6%A1%A3/index.html')
	assert.equal(appArticleFile('/docs/ui'), '/docs/ui.html')
	assert.equal(appArticleFile('/docs/ui/'), '/docs/ui/index.html')
	assert.equal(appArticleFile('/docs/ui/index.html'), '/docs/ui/index.html')
	assert.equal(appArticleFile('/docs/start/'), '/docs/start/index.html')
	assert.equal(appArticleFile('/docs/v1.2'), '/docs/v1.2.html')
	for (const name of ['start', 'start.html', 'extra', 'extra/', 'extra/index.html', 'logo.svg', 'LICENSE', 'manual', 'manual.html']) {
		assert.equal(appArticleFile('/docs/' + name), undefined)
	}
})

test('an app article names only its own shared fragments, and a landing page needs no layout fetch', async () => {
	const resources = createRewriteResources({}, { entryModules: [] })
	for (const home of [false, true]) {
		const { renderer: { c }, split } = createAppRenderer()
		const root = c('html', { lang: 'ja' },
			c('head', null, c('meta', { name: 'methanol-navigation', content: 'app' })),
			c('body', null,
				home ? null : c('nav', { 'data-methanol-fragment': '/docs/ja.txt' }),
				c('main', { 'data-methanol-outlet': home ? null : '' }, '日本語')))
		const entry = await prepareArticle(split(root), home ? '/ja/' : '/ja/intro')
		const layouts = new Map()
		const bytes = encodeArticle(entry, resources, layouts)
		const article = JSON.parse(await decodeArticle(new Response(bytes)))
		if (home) {
			assert.equal(layouts.size, 0)
			assert.ok((await expandArticle(article)).includes('<html lang="ja">'))
		} else {
			assert.deepEqual(article.fragments, ['/docs/ja.txt'])
			assert.equal(layouts.size, 1)
		}
	}
})
