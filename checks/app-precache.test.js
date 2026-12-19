import test from 'node:test'
import assert from 'node:assert/strict'
import '../src/register-loader.js'

const { createPrecacheManifest } = await import('../src/pwa.js')

const pages = [{ routeHref: '/docs/' }, { routeHref: '/docs/start' }, { routeHref: '/docs/zh/' }]
const files = [
	{ url: '/docs/index.html', revision: 'shell', lazy: false, priority: 1 },
	{ url: '/docs/index.html.bin', revision: 'home', lazy: false, priority: 2 },
	{ url: '/docs/icon.svg', revision: 'icon', lazy: false, priority: 3 },
	{ url: '/docs/custom.html', revision: 'custom', lazy: true, priority: 1 },
	{ url: '/docs/start.html.bin', revision: 'start', lazy: true, priority: 2 },
	{ url: '/docs/zh/index.html.bin', revision: 'zh', lazy: true, priority: 3 }
]

test('app precache folds article revisions into one deployment key and keeps standalone HTML', () => {
	const manifest = createPrecacheManifest([...files], {}, 'app', pages)
	assert.equal(manifest.installCount, 2)
	assert.equal(manifest.warmCount, 3)
	assert.deepEqual(manifest.entries.map(entry => entry.url), files.slice(0, 4).map(entry => entry.url))
	const updated = createPrecacheManifest([...files.slice(0, -1), { ...files.at(-1), revision: 'new' }], {}, 'app', pages)
	assert.notEqual(updated.articleRevision, manifest.articleRevision)
	assert.notEqual(updated.hash, manifest.hash)
	assert.deepEqual(updated.entries, manifest.entries)
})

test('app precache retains explicit membership when the site excludes or limits articles', () => {
	for (const manifest of [
		createPrecacheManifest(files.slice(0, -1), {}, 'app', pages),
		createPrecacheManifest([...files], { limit: 5 }, 'app', pages)
	]) {
		assert.equal(manifest.articleRevision, undefined)
		assert.deepEqual(manifest.entries.map(entry => entry.url), files.slice(0, 5).map(entry => entry.url))
	}
})

test('hybrid keeps per-article revisions and static warms every selected asset', () => {
	const hybrid = createPrecacheManifest([...files], {}, 'hybrid', pages)
	assert.equal(hybrid.articleRevision, undefined)
	assert.equal(hybrid.warmCount, 3)
	assert.equal(hybrid.entries.length, files.length)
	const standalone = createPrecacheManifest(files.map(entry => ({ ...entry, lazy: false })), {}, 'static', pages)
	assert.equal(standalone.articleRevision, undefined)
	assert.equal(standalone.warmCount, undefined)
	assert.equal(standalone.installCount, 4)
	assert.equal(standalone.entries.length, files.length)
})
