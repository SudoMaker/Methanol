import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { compile } from '@mdx-js/mdx'
import '../src/register-loader.js'
import { requestPath, routePathFromFile, htmlFileForRoute, routesForRequest } from '../src/routes.js'
import { linkResolve } from '../src/rehype-plugins/link-resolve.js'
import { state } from '../src/state.js'

const { createPagesContextFromPages } = await import('../src/page-context.js')
const { compilePageMdx } = await import('../src/mdx.js')
const { readCompiledMdxCache } = await import('../src/mdx-cache.js')
const { scanRenderedHtml, createRewriteResources, rewriteHtmlContent } = await import('../src/html/worker-html.js')

test('page routes and request aliases agree on the emitted file', () => {
	const root = resolve('pages')
	for (const [source, route, output] of [
		['index.mdx', '/', 'index.html'],
		['guide.md', '/guide', 'guide.html'],
		['guide/index.html', '/guide/', 'guide/index.html'],
		['zh/v1.2.mdx', '/zh/v1.2', 'zh/v1.2.html']
	]) {
		assert.equal(routePathFromFile(resolve(root, source), root), route)
		assert.equal(htmlFileForRoute(route), output)
		assert.deepEqual(routesForRequest('/' + output), [route])
	}
	assert.deepEqual(routesForRequest('/guide'), ['/guide', '/guide/'])
	assert.deepEqual(routesForRequest('/guide/index'), ['/guide/'])
	for (const name of ['.methanol/html/index.html', '_drafts/example.md', 'other/_hidden.mdx', '../pages2/page.md', 'image.png']) {
		assert.equal(routePathFromFile(resolve(root, name), root), null)
	}
})

test('preview and development strip only a complete base and preserve encoded page names', () => {
	assert.equal(requestPath('/docs', '/docs'), '/')
	assert.equal(requestPath('/docs/a%20b?source=home', '/docs'), '/a b')
	assert.equal(requestPath('/docs-alt/page', '/docs'), null)
	assert.equal(requestPath('/bad%escape', ''), null)
})

test('links to an actual HTML document retain the filename, query and fragment', async t => {
	const previous = state.PAGES_DIR
	t.after(() => { state.PAGES_DIR = previous })
	state.PAGES_DIR = resolve('checks/fixtures')
	const file = await compile({
		path: resolve(state.PAGES_DIR, 'guide/routing.mdx'),
		value: '[Custom HTML](../custom.html?lang=ja#intro)'
	}, { rehypePlugins: [linkResolve] })
	assert.ok(String(file).includes('../custom.html?lang=ja#intro'))
	assert.equal(file.data.methanolLinks.get(resolve(state.PAGES_DIR, 'custom.html')), true)
})

test('only parsed links contribute cache dependencies, including absent candidates', async t => {
	const previous = state.PAGES_DIR
	t.after(() => { state.PAGES_DIR = previous })
	state.PAGES_DIR = process.cwd()
	const file = await compile({
		path: resolve('sample.mdx'),
		value: [
			'[read][ref]', '', '[ref]: README.html?q=1#top', '',
			'[missing](missing.mdx)', '', '[outside](../elsewhere.md)', '',
			'`[sample](example.md)`', '', '```md', '[ignored](file.md)', '```'
		].join('\n')
	}, { rehypePlugins: [linkResolve] })
	assert.deepEqual([...file.data.methanolLinks], [
		[resolve('README.html'), false], [resolve('README.md'), true], [resolve('missing.mdx'), false]
	])
	assert.ok(String(file).includes('README?q=1#top'))
	assert.ok(String(file).includes('missing.mdx'))
})

test('a worker sees synchronized titles and navigation in its existing MDX context', async t => {
	const previous = { ...state }
	t.after(() => Object.assign(state, previous))
	Object.assign(state, { USER_THEME: {}, USER_MDX_CONFIG: {}, STARRY_NIGHT_ENABLED: true })
	const pages = ['index', 'guide', 'nested/index', 'nested/other'].map(name => {
		const relativePath = name + '.mdx'
		const path = resolve(state.PAGES_DIR, relativePath)
		const routePath = routePathFromFile(path, state.PAGES_DIR)
		return {
			name, path, relativePath, routePath, routeHref: routePath, frontmatter: {},
			isRoot: name.endsWith('index'), isIndex: name.endsWith('index'),
			hidden: name === 'nested/index',
			dir: name.startsWith('nested') ? 'nested' : '',
			segments: routePath.split('/').filter(Boolean), title: name,
			content: '# First\n\n> ```mdx\n> <Counter initial={3} />\n> ```'
		}
	})
	const context = createPagesContextFromPages({ pages })
	const { ctx } = await compilePageMdx(pages[0], context, { refreshPagesTree: false })
	const { result } = await readCompiledMdxCache(pages[0])
	assert.ok(result.code.includes('pl-c1'))
	const toc = [{ depth: 1, value: 'Guide' }]
	context.applyUpdates([{ id: 1, title: 'Guide', toc }])
	assert.equal(ctx.pagesTree.find(p => p.routePath === '/guide').title, 'Guide')
	assert.equal(ctx.pagesByRoute.get('/guide').toc, toc)
	// The nested language root is hidden from the outer sequence.
	assert.equal(ctx.getSiblings().next.title, 'Guide')
	assert.equal(context.getSiblings('/nested/').next.routePath, '/nested/other')
	const visibleRoot = createPagesContextFromPages({
		pages: pages.map(page => ({ ...page, hidden: false }))
	})
	assert.equal(visibleRoot.getSiblings('/').next.routePath, '/nested/')
	assert.equal(pages[0].title, 'First')
	assert.ok(!ctx.pagesTree.some(p => p.routePath === '/nested/other'))
	assert.ok(context.getPagesTree('/nested/other').some(p => p.routePath === '/nested/other'))
})

test('asset rewrites use parser offsets, preserve attributes and apply the base once', async t => {
	const previous = state.BUILD_BASE
	t.after(() => { state.BUILD_BASE = previous })
	state.BUILD_BASE = '/docs/'
	const input = '<HEAD><script>const text = "</head>"</script><script type="module" src="/a.js"></script></HEAD>' +
		'<img title="A &amp; B" src="/image.png?a=1&amp;b=2#item"><img src="/docs/logo.png">'
	const { html, plan, scan } = await scanRenderedHtml(input, '/')
	assert.deepEqual(scan.scripts, ['/a.js'])
	const resources = createRewriteResources({
		a: { file: 'assets/a.js', css: ['assets/a.css'] }
	}, { entryModules: [{ kind: 'script', publicPath: '/a.js', manifestKey: 'a' }] })
	const output = rewriteHtmlContent(html, plan, '/', resources)
	assert.ok(output.includes('const text = "</head>"'))
	assert.ok(output.includes('src="/docs/assets/a.js"'))
	assert.ok(output.includes('<link rel="stylesheet" href="/docs/assets/a.css"></HEAD>'))
	assert.ok(output.includes('title="A &amp; B" src="/docs/image.png?a=1&amp;b=2#item"'))
	assert.ok(output.endsWith('<img src="/docs/logo.png">'))
})
