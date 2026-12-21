import test from 'node:test'
import assert from 'node:assert/strict'
import { createPageLifecycle } from '../src/client/page-lifecycle.js'

function page(t, hooks, hydrate = () => {}) {
	globalThis.location = new URL('https://example.org/guide?demo=1')
	globalThis.document = Object.assign(new EventTarget(), {
		querySelector: () => ({ content: '/guide.js' }),
		querySelectorAll: () => [{ textContent: '[]', closest: () => null }]
	})
	t.after(() => {
		delete globalThis.document
		delete globalThis.location
	})
	return createPageLifecycle(hydrate, { '/guide.js': async () => hooks })
}

test('onload runs after hydration on each visit and onunload receives that visit’s aborted signal', async t => {
	const events = []
	const visits = []
	const lifecycle = page(t, {
		onload(context) {
			visits.push(context)
			events.push('load')
			return () => events.push('dispose')
		},
		onunload(context) {
			assert.equal(context, visits.at(-1))
			assert.ok(context.signal.aborted)
			events.push('unload')
		},
		prepare: () => assert.fail('duplicate setup'),
		cleanup: () => assert.fail('duplicate teardown')
	}, async () => events.push('hydrate'))
	document.addEventListener('methanol:prepare', () => events.push('theme'))
	for (let i = 0; i < 2; i++) {
		await lifecycle.mount()
		assert.equal(lifecycle.managed, true)
		assert.equal(visits[i].url.href, location.href)
		assert.ok(!visits[i].signal.aborted)
		lifecycle.unmount()
		assert.deepEqual(events.splice(0), ['theme', 'hydrate', 'load', 'unload', 'dispose'])
	}
	assert.notEqual(visits[0].signal, visits[1].signal)
})

test('leaving during async onload releases a late result exactly once', async t => {
	const started = Promise.withResolvers()
	const finish = Promise.withResolvers()
	const dispose = t.mock.fn()
	const onunload = t.mock.fn()
	const lifecycle = page(t, {
		onload() {
			started.resolve()
			return finish.promise
		},
		onunload
	})
	const loading = lifecycle.mount()
	await started.promise
	lifecycle.unmount()
	assert.equal(onunload.mock.callCount(), 1)
	finish.resolve(dispose)
	await loading
	assert.equal(dispose.mock.callCount(), 1)
})

test('legacy hook exports still work and scripts without hooks still need a new document', async t => {
	const hooks = { prepare: t.mock.fn(), cleanup: t.mock.fn() }
	const lifecycle = page(t, hooks)
	await lifecycle.mount()
	assert.equal(lifecycle.managed, true)
	lifecycle.unmount()
	assert.equal(hooks.prepare.mock.callCount(), 1)
	assert.equal(hooks.cleanup.mock.callCount(), 1)
	delete hooks.prepare
	delete hooks.cleanup
	await lifecycle.mount()
	assert.equal(lifecycle.managed, false)
	lifecycle.unmount()
})
