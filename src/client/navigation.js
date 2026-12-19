/* Copyright Yukino Song, SudoMaker Ltd.
 *
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 * 	http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

import { decodeArticle, expandArticle } from './article.js'
import { createArticleCache } from './article-cache.js'
import { watchIntent } from './intent.js'
import { createPageLifecycle } from './page-lifecycle.js'
import { appArticleFile } from './app-route.js'
import { htmlFileForRoute } from '../base.js'

const marker = 'meta[name="methanol-navigation"]'
const persistent = '[data-methanol-persist]'
const outlet = '[data-methanol-outlet]'

async function loadArticle(url, signal) {
	let response
	try {
		const cache = __METHANOL_APP__ && url.endsWith('.html.bin') ? 'no-cache' : 'default'
		response = await fetch(url, { signal, mode: 'same-origin', cache })
	} catch (cause) {
		throw new Error('Network unavailable', { cause })
	}
	if (!response.ok) throw new Error('Page unavailable', { cause: response })
	if (url.endsWith('.html.bin') && response.headers.get('Content-Type')?.toLowerCase().startsWith('text/html')) {
		// Hosts with a blanket SPA rewrite may answer a missing article with the shell.
		throw new Error('Article not found', { cause: { status: 404 } })
	}
	return url.endsWith('.html.bin') ? decodeArticle(response) : response.text()
}

let read = createArticleCache(loadArticle)

async function fillFragments(root, retained, signal, loaded) {
	const targets = root.querySelectorAll('[data-methanol-fragment]:empty')
	await Promise.all(Array.from(targets, async target => {
		if (retained.has(target.closest(persistent))) return
		const href = target.dataset.methanolFragment
		const html = loaded?.get(href) ?? await read(href, signal)
		signal?.throwIfAborted()
		target.innerHTML = html
	}))
}

// Only the existing application modules may survive a swap. A page with
// custom scripts, a different runtime or its own base needs a fresh document.
function scripts(root) {
	if (root.querySelector('base, script:not([data-rfrm]):not([type="module"][src])')) return null
	return Array.from(root.querySelectorAll('script[type="module"]'), script => script.getAttribute('src'))
}

function pageFile(url, anchor, base, appFile) {
	if (url.origin !== location.origin || !url.pathname.startsWith(base) || url.pathname === location.pathname) return
	if (anchor instanceof HTMLFormElement || anchor?.hasAttribute('data-methanol-reload') ||
		anchor?.relList?.contains('external') || anchor?.hasAttribute('download') ||
		(anchor?.target && anchor.target !== '_self')) return
	if (appFile) return appFile(url.pathname)
	const name = url.pathname.slice(url.pathname.lastIndexOf('/') + 1)
	if (name.endsWith('.html')) return url.pathname
	if (!name.includes('.')) return '/' + htmlFileForRoute(url.pathname)
}

function keepLandingPage(initial) {
	// Capture the server markup before hydration consumes its script markers.
	const layout = initial.dataset.layout
	const parts = layout
		? [document.head.outerHTML, ...Array.from(document.querySelectorAll(outlet), node => node.outerHTML)]
		: [document.documentElement.outerHTML]
	const route = new URL(initial.dataset.route, location.href).pathname
	read.seed('/' + htmlFileForRoute(route) + '.bin', JSON.stringify({ layout, parts }))
}

function updateHead(next) {
	// Keep shared resources attached, including their media and preload attributes.
	const links = [...document.head.querySelectorAll('link')]
	for (const node of [...document.head.children]) {
		if (!node.matches('script, link')) node.remove()
	}
	for (const node of [...next.head.children]) {
		if (node.matches('script')) continue
		if (node.matches('link')) {
			const index = links.findIndex(link => link.isEqualNode(node))
			if (index !== -1) {
				links.splice(index, 1)
				continue
			}
		}
		document.head.append(node)
	}
	for (const link of links) link.remove()
}

export async function startNavigation(hydrate, pageScripts) {
	const initial = document.querySelector(marker)
	if (!initial) return
	const lifecycle = createPageLifecycle(hydrate, pageScripts)
	const modules = scripts(document)
	const base = initial.dataset.base
	const navigation = window.navigation
	const enabled = process.env.NODE_ENV === 'production' && navigation && modules && window.DecompressionStream
	const app = __METHANOL_APP__ && process.env.NODE_ENV === 'production'
	const appFile = app ? appArticleFile : null
	let pending
	let cancelIntent
	window.addEventListener('pagehide', event => {
		pending?.abort()
		if (!event.persisted) lifecycle.unmount()
	})

	if (app) {
		if (navigator.serviceWorker) {
			let controller = navigator.serviceWorker.controller
			navigator.serviceWorker.addEventListener('controllerchange', () => {
				// A replacement worker owns a new revision map. Let existing reads
				// finish in the old cache without populating the new one.
				if (controller) read = createArticleCache(loadArticle)
				controller = navigator.serviceWorker.controller
			})
			// Offline fallback bytes may predate the worker's current revision.
			window.addEventListener('online', () => {
				if (controller) read = createArticleCache(loadArticle)
			})
		}
		pending = new AbortController()
		const missing = performance.getEntriesByType('navigation')[0]?.responseStatus === 404
		const file = (!missing && appFile(location.pathname)) || base + '404.html'
		await visit(file, pending.signal, true)
	} else {
		if (enabled) keepLandingPage(initial)
		try {
			await fillFragments(document, new Map())
		} catch (error) {
			console.error('Unable to load shared navigation', error)
		}
		await lifecycle.mount()
	}
	if (!enabled) return

	cancelIntent = watchIntent((anchor, signal) => {
		if (!lifecycle.managed) return
		const file = pageFile(new URL(anchor.href), anchor, base, appFile)
		if (file) return read(file + '.bin', signal)
	})

	function showFailure(error) {
		console.error('Unable to load the article', error)
		lifecycle.unmount()
		const meta = document.querySelector(marker)
		if (meta) delete meta.dataset.layout
		const retry = document.createElement('button')
		retry.addEventListener('click', () => location.reload())
		retry.textContent = 'Try again'
		document.body.replaceChildren('This page could not be loaded. ', retry)
	}

	async function visit(file, signal, first = false) {
		try {
			// Claim the request before releasing any speculative reader.
			const payload = read(file + '.bin', signal)
			cancelIntent?.()
			const article = JSON.parse(await payload)
			const partial = !article.fullBody && article.layout && article.layout === document.querySelector(marker)?.dataset.layout
			let html, loaded
			if (partial) {
				html = article.parts.join('')
			} else {
				const load = path => read(path, signal)
				const layout = expandArticle(article, base, load)
				if (first && article.fragments) {
					loaded = new Map()
					await Promise.all([layout, ...article.fragments.map(async href => loaded.set(href, await load(href)))])
				}
				html = await layout
			}
			signal.throwIfAborted()
			const next = new DOMParser().parseFromString(html, 'text/html')
			const meta = next.querySelector(marker)
			const route = meta && new URL(meta.dataset.route, location.href).pathname
			if (meta?.content !== initial.content || meta.dataset.base !== base ||
				'/' + htmlFileForRoute(route) !== file) {
				throw new Error('Incompatible article')
			}
			if (JSON.stringify(scripts(next)) !== JSON.stringify(modules)) {
				// A deployment may have replaced the running shell. Only a warm
				// navigation can retry as a document, never loop on startup.
				if (!first) return location.reload()
				throw new Error('Incompatible startup modules')
			}

			if (app && article.layout) meta.dataset.layout = article.layout
			const current = new Map(Array.from(document.querySelectorAll(persistent), node => [node.dataset.methanolPersist, node]))
			const retained = new Map()
			if (!partial) {
				for (const node of next.querySelectorAll(persistent)) {
					const old = current.get(node.dataset.methanolPersist)
					if (old) retained.set(node, old)
				}
			}
			await fillFragments(next, retained, signal, loaded)
			signal.throwIfAborted()
			let mounted
			const swap = () => {
				if (signal.aborted) return
				if (!first) lifecycle.unmount(new Set(partial ? current.values() : retained.values()))
				if (partial) {
					const replacements = next.querySelectorAll(outlet)
					const outlets = document.querySelectorAll(outlet)
					if (outlets.length !== replacements.length) throw new Error('Incompatible outlets')
					outlets.forEach((node, i) => node.replaceWith(replacements[i]))
				} else {
					const body = document.adoptNode(next.body)
					for (const [node, old] of retained) node.replaceWith(old)
					document.body.replaceWith(body)
					document.documentElement.lang = next.documentElement.lang
					document.documentElement.dir = next.documentElement.dir
				}
				updateHead(next)
				const main = document.querySelector('main')
				if (main && !first) {
					if (!main.hasAttribute('tabindex')) main.tabIndex = -1
					main.focus({ preventScroll: true })
				}
				// The URL committed before these anchors existed. Ask the browser
				// to resolve the fragment again without creating a history entry.
				if (location.hash) location.replace(location.href)
				else window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
				mounted = lifecycle.mount()
			}
			if (!first && document.startViewTransition && matchMedia('(prefers-reduced-motion: no-preference)').matches) {
				const transition = document.startViewTransition(swap)
				transition.ready.catch(() => {})
				await transition.updateCallbackDone
			} else swap()
			await mounted
		} catch (error) {
			if (signal.aborted) return
			if (app) {
				// The destination may be a server route outside the app. Give
				// the host one chance to serve it, including an actual HTTP 404.
				if (!first && error.cause?.status === 404) return location.reload()
				const fallback = error.cause?.status === 404 ? appFile(base + '404')
					: error.cause instanceof TypeError || error.cause?.status === 503 ? appFile(base + 'offline') : null
				if (fallback && file !== fallback && file !== base + 'offline.html') return visit(fallback, signal, first)
				showFailure(error)
				return
			}
			console.warn('Loading the destination as a document', error)
			location.reload()
		}
	}

	navigation.addEventListener('navigate', event => {
		if (event.defaultPrevented || event.hashChange || event.downloadRequest != null) return
		const url = new URL(event.destination.url)
		if (url.pathname !== location.pathname) pending?.abort()
		if (!event.canIntercept || event.formData || event.navigationType === 'reload' ||
			(event.navigationType === 'traverse' && !event.destination.sameDocument)) return
		const file = pageFile(url, event.sourceElement, base, appFile)
		if (!file) return
		if (!lifecycle.managed) {
			// A legacy page script needs document teardown, including on Back.
			if (event.navigationType === 'traverse') event.intercept({ handler: () => location.reload() })
			return
		}

		// Finish native navigation synchronously. Waiting for the network or
		// hydration here makes the browser show a document loading indicator.
		// A completed event's signal no longer tracks superseding navigations.
		event.intercept({
			focusReset: 'manual',
			scroll: 'manual',
			handler() {
				pending = new AbortController()
				void visit(file, pending.signal)
			}
		})
	})
}
