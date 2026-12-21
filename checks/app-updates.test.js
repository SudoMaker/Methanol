import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { buildSync } from 'esbuild'
import '../src/register-loader.js'

const { createPrecacheManifest } = await import('../src/pwa.js')
const origin = 'https://docs.example'
const scope = origin + '/manual/'
const { outputFiles } = buildSync({
	entryPoints: ['src/client/sw.js'],
	bundle: true,
	write: false,
	define: {
		__METHANOL_APP__: 'true',
		__METHANOL_NAVIGATION__: 'true',
		__METHANOL_APP_RULES__: 'null',
		'import.meta.env': JSON.stringify({ BASE_URL: '/manual/' })
	}
})

// Start a new worker for each deployment, sharing only Cache Storage. Exercise
// its real fetch handler with an in-memory origin and no persistent IndexedDB.
function deploy(articles, cache) {
	const groups = new Map()
	const entries = Array.from(articles, ([url, bytes]) => ({
		url, lazy: true, priority: 1, revision: createHash('sha256').update(bytes).digest('base64')
	}))
	const pages = entries.map(({ url }) => ({ routeHref: url.slice(0, -'.html.bin'.length) }))
	const manifest = createPrecacheManifest(entries, {}, 'app', pages, groups)
	const requests = []
	let handle
	const worker = {
		location: new URL('sw.js', scope),
		registration: { scope },
		addEventListener(name, fn) {
			if (name === 'fetch') handle = fn
		},
		offline: false,
		requests,
		manifest,
		async read(path) {
			const request = new Request(new URL(path, origin))
			let result
			handle({ request, respondWith(promise) { result = promise } })
			return result
		}
	}
	const script = outputFiles[0].text.replaceAll('__METHANOL_MANIFEST_HASH__', manifest.hash)
	runInNewContext(script, {
		self: worker, URL, Request, Response, Headers, TextEncoder, crypto, btoa,
		caches: { open: async () => ({
			match: async key => cache.get(key)?.clone(),
			put: async (key, response) => cache.set(key, response)
		}) },
		async fetch(input) {
			const url = new URL(input.url ?? input, origin)
			const path = url.pathname
			if (path === '/manual/precache-manifest.json') {
				assert.equal(url.searchParams.get('v'), manifest.hash)
				return Response.json(manifest)
			}
			if (worker.offline) throw new TypeError('Offline')
			requests.push(path)
			for (const [hash, json] of groups) {
				if (path === '/manual/assets/revisions/' + hash + '.json') return new Response(json)
			}
			const file = articles.get(decodeURIComponent(path))
			return file ? new Response(file) : new Response(null, { status: 404 })
		}
	})
	return worker
}

test('only an edited article crosses the network, even with other cached articles in its group', async () => {
	const cache = new Map()
	const files = new Map(Array.from({ length: 100 }, (_, i) => ['/manual/文档-' + i + '.html.bin', 'page ' + i]))
	const first = deploy(files, cache)
	for (const path of files.keys()) assert.equal(await (await first.read(path)).text(), files.get(path))
	assert.equal(first.requests.length, files.size)

	const changed = files.keys().next().value
	files.set(changed, 'revised')
	const next = deploy(files, cache)
	const different = next.manifest.articleRevision.filter((hash, i) => hash !== first.manifest.articleRevision[i])
	assert.equal(different.length, 1)
	await Promise.all(Array.from(files, async ([path, text]) => {
		assert.equal(await (await next.read(path)).text(), text)
	}))
	assert.deepEqual(next.requests, [
		'/manual/assets/revisions/' + different[0] + '.json',
		new URL(changed, origin).pathname
	])
	const restart = deploy(files, cache)
	for (const path of files.keys()) assert.equal(await (await restart.read(path)).text(), files.get(path))
	assert.deepEqual(restart.requests, [])
})

test('offline reads do not mark stale bytes current, and removed articles stay removed', async () => {
	const cache = new Map()
	const path = '/manual/start.html.bin'
	const other = '/manual/guide.html.bin'
	const first = deploy(new Map([[path, 'old'], [other, 'guide']]), cache)
	await first.read(path)
	await first.read(other)
	const next = deploy(new Map([[path, 'new']]), cache)
	next.offline = true
	assert.equal(await (await next.read(path)).text(), 'old')
	next.offline = false
	assert.equal(await (await next.read(path)).text(), 'new')
	assert.equal((await next.read(other)).status, 404)
	assert.ok(!next.requests.includes(other))
})

test('clean URL redirects belong to the browser, internal shell redirects stay private', async () => {
	let handle
	const manifest = {
		hash: 'build',
		entries: [{ url: '/manual/guide.html.bin' }, { url: '/manual/index.html' }]
	}
	const requests = []
	runInNewContext(outputFiles[0].text.replaceAll('__METHANOL_MANIFEST_HASH__', manifest.hash), {
		self: {
			location: new URL('sw.js', scope),
			registration: { scope },
			addEventListener(name, fn) { if (name === 'fetch') handle = fn }
		},
		URL, Request, Response, Headers, setTimeout, clearTimeout,
		caches: { open: async () => ({ match: async () => undefined, put: async () => {} }) },
		async fetch(request) {
			if (typeof request === 'string') return Response.json(manifest)
			requests.push([request.url, request.redirect])
			if (request.url === scope + 'custom.html') return Response.redirect(scope + 'custom', 308)
			return Object.defineProperty(new Response('shell'), 'redirected', { value: true })
		}
	})

	const read = filename => new Promise(resolve => {
		handle({ request: new Request(scope + filename, { redirect: 'manual' }), respondWith: resolve })
	})
	const custom = await read('custom.html')
	assert.equal(custom.status, 308)
	const shell = await read('guide.html')
	assert.equal(shell.redirected, false)
	assert.equal(await shell.text(), 'shell')
	assert.deepEqual(requests, [[scope + 'custom.html', 'manual'], [scope + 'index.html', 'follow']])
})
