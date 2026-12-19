import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { createArticleCache } from '../src/client/article-cache.js'

test('the landing article can be seeded before hydration and shares the cache budget', async () => {
	const loads = []
	const read = createArticleCache(async key => {
		loads.push(key)
		return 'loaded'
	})
	const html = '<main>Start</main>'
	read.seed('/start', html)
	read.seed('/oversized', 'x'.repeat(2 ** 21 + 1))
	assert.equal(await read('/start'), html)
	assert.equal(await read('/oversized'), 'loaded')
	read.seed('/large', 'x'.repeat(2 ** 21))
	assert.equal(await read('/start'), 'loaded')
	assert.deepEqual(loads, ['/oversized', '/start'])
})

test('a navigation shares a prefetch and survives pointer cancellation', async () => {
	const payload = Promise.withResolvers()
	let loadSignal
	let loads = 0
	const read = createArticleCache((key, signal) => {
		loads++
		loadSignal = signal
		return payload.promise
	})
	const hover = new AbortController()
	const click = new AbortController()
	const prefetch = read('/guide', hover.signal)
	const visit = read('/guide', click.signal)
	hover.abort()
	await assert.rejects(prefetch, { name: 'AbortError' })
	assert.equal(loadSignal.aborted, false)
	payload.resolve('article')
	assert.equal(await visit, 'article')
	assert.equal(getEventListeners(click.signal, 'abort').length, 0)
	await assert.rejects(read('/guide', hover.signal), { name: 'AbortError' })
	assert.equal(await read('/guide'), 'article')
	assert.equal(loads, 1)
})

test('the last abort cancels the load and late results cannot displace its retry', async () => {
	const loads = []
	const read = createArticleCache((key, signal) => {
		const result = Promise.withResolvers()
		loads.push({ signal, ...result })
		return result.promise
	})
	const leave = new AbortController()
	await assert.rejects(read('/api', AbortSignal.abort()), { name: 'AbortError' })
	const first = read('/api', leave.signal)
	const second = read('/api', leave.signal)
	leave.abort()
	assert.equal(loads.length, 1)
	assert.equal(loads[0].signal.aborted, true)
	const retry = read('/api')
	loads[0].resolve('stale')
	await Promise.all([first, second].map(result => assert.rejects(result, { name: 'AbortError' })))
	const joined = read('/api')
	assert.equal(loads.length, 2)
	loads[1].resolve('fresh')
	assert.deepEqual(await Promise.all([retry, joined, read('/api')]), ['fresh', 'fresh', 'fresh'])
	assert.equal(await read('/api'), 'fresh')
})

test('a failed load releases every reader and allows a fresh attempt', async () => {
	const visit = new AbortController()
	let loads = 0
	const read = createArticleCache(async () => {
		if (++loads === 1) throw new Error('unavailable')
		return ''
	})
	const a = read('/retry', visit.signal)
	const b = read('/retry')
	await Promise.all([assert.rejects(a, /unavailable/), assert.rejects(b, /unavailable/)])
	assert.equal(getEventListeners(visit.signal, 'abort').length, 0)
	assert.equal(await read('/retry'), '')
	assert.equal(await read('/retry'), '')
	assert.equal(loads, 2)
})

test('an abandoned fetch can reject after its caller has left', async () => {
	const fetch = Promise.withResolvers()
	const read = createArticleCache(key => fetch.promise)
	const hover = new AbortController()
	const result = read('/hover', hover.signal)
	hover.abort()
	await assert.rejects(result, { name: 'AbortError' })
	fetch.reject(new Error('network canceled'))
})

test('the 33rd article evicts the least recently read entry', async () => {
	let loads = 0
	const read = createArticleCache(async () => String(++loads))
	for (let i = 0; i < 32; i++) await read('/' + i)
	assert.equal(await read('/0'), '1')
	assert.equal(await read('/32'), '33')
	assert.equal(await read('/0'), '1')
	assert.equal(await read('/1'), '34')
})

test('the string budget limits large articles and oversized loads bypass storage', async () => {
	const loads = []
	const read = createArticleCache(async key => {
		loads.push(key)
		return '字'.repeat(key === 'big' ? 2 ** 21 + 1 : 2 ** 20)
	})
	for (const key of ['a', 'b', 'big', 'big', 'a', 'c', 'a', 'b']) await read(key)
	assert.deepEqual(loads, ['a', 'b', 'big', 'big', 'c', 'b'])
})
