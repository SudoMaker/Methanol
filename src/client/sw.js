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

import { cached, cachedStr } from '../utils.js'
import { normalizeBasePrefix } from '../base.js'
import { appArticleFile } from './app-route.js'
import { decodeArticle, expandArticle } from './article.js'

const MANIFEST_HASH = '__METHANOL_MANIFEST_HASH__'
const DEFAULT_BATCH_SIZE = 5
const REVISION_HEADER = 'X-Methanol-Revision'

const resolveBasePrefix = cached(() => normalizeBasePrefix(import.meta.env?.BASE_URL || '/'))

const withBase = cachedStr((path) => {
	const prefix = resolveBasePrefix()
	if (!prefix || path.startsWith(`${prefix}/`)) return path
	return `${prefix}${path}`
})

const MANIFEST_URL = withBase('/precache-manifest.json')

const SHELL_URL = new URL(withBase('/index.html'), self.location.origin).href
const NOT_FOUND_URL = __METHANOL_APP__ ? SHELL_URL : new URL(withBase('/404.html'), self.location.origin).href
const OFFLINE_FALLBACK_URL = __METHANOL_APP__ ? SHELL_URL : new URL(withBase('/offline.html'), self.location.origin).href

const PAGES_CACHE = withBase(':methanol-pages-swr')
const ASSETS_CACHE = withBase(':methanol-assets-swr')


let manifestCache = null
let manifestPromise = null
let manifestIndexCache = null

async function loadManifest(force = false) {
	if (manifestCache && !force) return manifestCache
	if (manifestPromise && !force) return manifestPromise
	manifestPromise = (async () => {
		if (!force) {
			const cached = await idbGet(KEY_MANIFEST_DATA).catch(() => null)
			if (cached?.entries && cached.hash === MANIFEST_HASH) {
				manifestCache = cached
				manifestIndexCache = null
				return cached
			}
		}
		try {
			const url = new URL(MANIFEST_URL, self.location.origin)
			url.searchParams.set('v', MANIFEST_HASH)
			const res = await fetch(url.href, { cache: 'no-store' })
			if (!res || !res.ok) {
				throw new Error('manifest fetch failed')
			}
			const data = await res.json()
			if (data.hash !== MANIFEST_HASH) throw new Error('Service worker and manifest versions differ')
			const entries = Array.isArray(data?.entries) ? data.entries : []
			const normalized = entries
				.filter((entry) => entry && entry.url)
				.map((entry) => ({
					url: new URL(entry.url, self.location.href).toString(),
					revision: entry.revision ?? null
				}))
			const installCount = Number.isFinite(data?.installCount)
				? Math.max(0, Math.min(normalized.length, data.installCount))
				: normalized.length
			const batchSize = Number.isFinite(data?.batchSize) && data.batchSize > 0
				? Math.floor(data.batchSize)
				: DEFAULT_BATCH_SIZE
			const result = {
				entries: normalized,
				installCount,
				warmCount: data.warmCount,
				batchSize,
				articleRevision: data.articleRevision,
				hash: data.hash
			}
			manifestCache = result
			manifestIndexCache = null
			return result
		} catch (error) {
			if (manifestCache) return manifestCache
			throw error
		} finally {
			manifestPromise = null
		}
	})()
	return manifestPromise
}

async function getManifestIndex() {
	if (manifestIndexCache) return manifestIndexCache
	const { entries } = await loadManifest()
	manifestIndexCache ??= new Map(entries.map(entry => [manifestKey(entry.url), entry.revision]))
	return manifestIndexCache
}

// An installing worker and the active worker share the same checkpoint.
function withManifestLock(task) {
	return navigator.locks ? navigator.locks.request(DB_NAME, task) : task()
}

self.addEventListener('install', (event) => {
	self.skipWaiting()
	event.waitUntil(withManifestLock(async () => {
		const changed = (await idbGet(KEY_MANIFEST)) !== MANIFEST_HASH
		const manifest = await loadManifest(changed)
		await installManifest(manifest)
		// Keep the active worker's offline manifest until the install succeeds.
		await idbSet(KEY_MANIFEST_DATA, manifest)
		if (changed) {
			await idbSet(KEY_INDEX, 0)
			await idbSet(KEY_MANIFEST, MANIFEST_HASH)
		}
	}))
})

function appArticleURL(url) {
	if (!url.startsWith(self.registration.scope)) return
	const { origin, pathname } = new URL(url)
	const file = appArticleFile(pathname)
	return file && origin + file + '.bin'
}

async function installManifest(manifest) {
	const pageCache = await openCache(PAGES_CACHE)
	const assetCache = await openCache(ASSETS_CACHE)
	const entries = manifest.entries.slice(0, manifest.installCount)
	const batchSize = Math.max(1, manifest.batchSize || DEFAULT_BATCH_SIZE)
	const { failedIndex } = await runConcurrentQueue(entries, {
		concurrency: batchSize,
		handler: async ({ url, revision }) => {
			const isHtml = url.endsWith('.html')
			const cacheName = isHtml ? PAGES_CACHE : ASSETS_CACHE
			const cached = await matchCache(cacheName, url)
			if (!shouldRevalidateCached(cached, revision)) return true
			const cache = isHtml ? pageCache : assetCache
			return fetchAndCache(cache, url, revision)
		}
	})
	if (failedIndex !== null) {
		throw new Error('install cache failed')
	}
	if (__METHANOL_APP__) {
		// The first visit fetched its article before this worker controlled the
		// tab. An unknown or unavailable deep link must not fail installation.
		const index = await getManifestIndex()
		const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
		const open = new Set(clients.map(client => appArticleURL(client.url)).filter(Boolean))
		await runConcurrentQueue([...open], {
			concurrency: batchSize,
			stopOnError: false,
			handler: url => {
				const revision = index.get(url) ?? manifest.articleRevision
				if (revision) return serveCachedFile(new Request(url), revision, ASSETS_CACHE)
			}
		})
	}
}

self.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			await self.clients.claim()
			await warmManifestResumable()
		})()
	)
})

function stripSearch(urlString) {
	const u = new URL(urlString, self.location.href)
	u.search = ''
	u.hash = ''
	return u
}

function manifestKey(urlString) {
	return stripSearch(urlString).toString()
}

function hasExtension(pathname) {
	const last = pathname.split('/').pop() || ''
	return last.includes('.')
}

/**
 * Clean-url mapping rules (network fallback candidates)
 * - /foo/ -> /foo/index.html
 * - /foo  -> /foo.html
 */
function htmlFallback(pathname) {
	if (pathname.endsWith('/')) return pathname + 'index.html'
	if (!hasExtension(pathname)) return pathname + '.html'
	return null
}

/**
 * Normalized HTML cache key:
 * - /foo/ -> /foo/index.html
 * - /foo  -> /foo.html
 * - ignore query params
 */
function normalizeNavigationURL(url) {
	const u = stripSearch(url.toString())

	if (u.pathname.endsWith('/')) {
		u.pathname += 'index.html'
		return u
	}
	if (!hasExtension(u.pathname)) {
		u.pathname += '.html'
		return u
	}
	return u
}

function isHtmlNavigation(request) {
	return request.mode === 'navigate'
}

function isPrefetch(request) {
	const purpose = request.headers.get('Purpose') || request.headers.get('Sec-Purpose')
	return purpose === 'prefetch'
}

async function openCache(name) {
	return caches.open(name)
}

const asleep = (timeout) => new Promise((r) => setTimeout(r, timeout))

async function runConcurrentQueue(list, { concurrency, handler, stopOnError = true }) {
	if (!list.length) return { ok: true, failedIndex: null }

	let cursor = 0
	let failedIndex = null

	const workerSet = new Array(concurrency)

	const worker = async (slot, itemIndex, data) => {
		// A failed request must still let the queue drain before releasing the lock.
		let ok
		try {
			ok = await handler(data)
		} catch {
			ok = false
		}

		if (!ok && stopOnError) {
			if (failedIndex === null || itemIndex < failedIndex) failedIndex = itemIndex
			return -1
		}

		return slot
	}

	for (let i = 0; i < concurrency && cursor < list.length; i++) {
		const itemIndex = cursor
		workerSet[i] = worker(i, itemIndex, list[cursor++])
		await asleep(5)
	}

	while (cursor < list.length) {
		const finishedIndex = await Promise.race(workerSet)
		if (finishedIndex < 0) {
			break
		}
		await asleep(1)
		const itemIndex = cursor
		workerSet[finishedIndex] = worker(finishedIndex, itemIndex, list[cursor++])
	}

	await Promise.allSettled(workerSet)

	return { ok: failedIndex === null, failedIndex }
}

function shouldRevalidateCached(cached, currentRevision) {
	if (!cached) return true
	if (currentRevision == null) return false
	const cachedRevision = cached.headers?.get?.(REVISION_HEADER)
	if (cachedRevision == null) return true
	return cachedRevision !== String(currentRevision)
}

// The URL selects the same group across deployments. Only an existing cache
// entry from a different version needs the individual article digests.
const revisionGroups = new Map()

async function articleVersion(url, groups, cached) {
	const path = new URL(url).pathname
	const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(path))
	const revision = groups[new Uint8Array(hash)[0] % groups.length]
	if (!revision) return { missing: true }
	if (!cached || !shouldRevalidateCached(cached, revision)) return { revision }

	if (!revisionGroups.has(revision)) {
		const href = withBase('/assets/revisions/' + revision + '.json')
		const load = fetch(href, { cache: 'force-cache' }).then(response => {
			if (!response.ok) throw new Error('Article revisions unavailable')
			return response.json()
		})
		revisionGroups.set(revision, load)
	}
	try {
		const pages = await revisionGroups.get(revision)
		return { revision, digest: pages[path], missing: !pages[path] }
	} catch {
		// An offline lookup must not prevent a later online retry. The ordinary
		// network path can still serve the page or fall back to the old bytes.
		revisionGroups.delete(revision)
		return { revision }
	}
}

async function bufferResponse(response, revision = null) {
	const body = await response.clone().arrayBuffer()
	const headers = new Headers(response.headers)
	if (revision != null) {
		headers.set(REVISION_HEADER, String(revision))
	}
	return new Response(body, {
		status: response.status,
		statusText: response.statusText,
		headers
	})
}

async function fetchAndCache(cache, urlString, revision = null) {
	const req = new Request(urlString, {
		redirect: 'follow',
		cache: 'no-store',
		credentials: 'same-origin'
	})

	let res
	try {
		res = await fetch(req)
	} catch {
		return false
	}

	if (!res || !res.ok || res.type === 'opaqueredirect') return false
	const responseUrl = res.url || ''

	let buffered
	try {
		buffered = await bufferResponse(res, revision)
	} catch {
		return false
	}

	await cache.put(stripSearch(urlString).toString(), buffered.clone())
	if (responseUrl && responseUrl !== urlString) {
		const redirectKey = stripSearch(responseUrl).toString()
		if (redirectKey !== stripSearch(urlString).toString()) {
			await cache.put(redirectKey, buffered.clone())
		}
	}
	return true
}

async function matchAnyCache(urlString) {
	const keyUrl = stripSearch(urlString).toString()
	return caches.match(keyUrl, { ignoreSearch: true })
}

async function matchCache(cacheName, urlString) {
	const cache = await openCache(cacheName)
	const keyUrl = stripSearch(urlString).toString()
	return cache.match(keyUrl, { ignoreSearch: true })
}

async function putCache(cacheName, urlString, response, revision = null) {
	const cache = await openCache(cacheName)
	const keyUrl = stripSearch(urlString).toString()
	let toCache = response
	if (cacheName === PAGES_CACHE || cacheName === ASSETS_CACHE) {
		try {
			toCache = await bufferResponse(response, revision)
		} catch {
			return false
		}
	}

	try {
		await cache.put(keyUrl, toCache.clone())
	} catch {
		return false
	}
	return true
}

function fetchWithTimeout(request, timeout = 8000) {
	let timer = null
	return Promise.race([
		fetch(request),
		new Promise((_, reject) => {
			timer = setTimeout(() => reject(new Error('Timeout')), timeout)
		})
	]).finally(() => clearTimeout(timer))
}

async function fetchWithCleanUrlFallback(event, originalRequest, { usePreload = true, allowNotOk = false } = {}) {
	const originalUrl = new URL(originalRequest.url)

	// Prefer preload response for the ORIGINAL navigation URL
	if (usePreload && event.preloadResponse) {
		try {
			// Ensure preload has a chance to settle to avoid Chrome cancellation warnings.
			event.waitUntil(event.preloadResponse.catch(() => {}))
			const preloaded = await event.preloadResponse
			if (preloaded && preloaded.ok) return preloaded
		} catch {}
	}

	try {
		const res = await fetchWithTimeout(
			new Request(originalRequest.url, {
				method: 'GET',
				headers: originalRequest.headers,
				credentials: originalRequest.credentials,
				redirect: 'follow',
				referrer: originalRequest.referrer,
				referrerPolicy: originalRequest.referrerPolicy,
				integrity: originalRequest.integrity,
				cache: originalRequest.cache
			})
		)
		if (res && (allowNotOk || res.ok)) return res
	} catch {}

	const fallback = htmlFallback(originalUrl.pathname)

	if (!fallback) {
		return null
	}

	const u2 = new URL(originalUrl.toString())
	u2.pathname = fallback

	try {
		const req2 = new Request(u2.toString(), {
			method: 'GET',
			headers: originalRequest.headers,
			credentials: originalRequest.credentials,
			redirect: 'follow',
			referrer: originalRequest.referrer,
			referrerPolicy: originalRequest.referrerPolicy,
			integrity: originalRequest.integrity,
			cache: originalRequest.cache
		})

		const res2 = await fetchWithTimeout(req2)
		if (res2 && (allowNotOk || res2.ok)) return res2
	} catch {}

	return null
}

function withStatus(response, status) {
	const headers = new Headers(response.headers)
	return new Response(response.clone().body, { status, statusText: response.statusText, headers })
}

async function serveNotFound() {
	const cached = await matchCache(PAGES_CACHE, NOT_FOUND_URL)
	if (cached) return withStatus(cached, 404)

	try {
		const res = await fetch(NOT_FOUND_URL)
		if (res && res.ok) {
			await putCache(PAGES_CACHE, NOT_FOUND_URL, res.clone())
			return withStatus(res, 404)
		}
	} catch {}

	return new Response('Not Found', {
		status: 404,
		headers: { 'Content-Type': 'text/plain; charset=utf-8' }
	})
}

async function serveOffline() {
	const cached = await matchCache(PAGES_CACHE, OFFLINE_FALLBACK_URL)
	if (cached) return withStatus(cached, 503)

	const anyCached = await matchAnyCache(OFFLINE_FALLBACK_URL)
	if (anyCached) {
		await putCache(PAGES_CACHE, OFFLINE_FALLBACK_URL, anyCached.clone())
		return withStatus(anyCached, 503)
	}

	return new Response('Offline', {
		status: 503,
		headers: { 'Content-Type': 'text/plain; charset=utf-8' }
	})
}

const handleNavigationRequest = async (event, request, index) => {
	if (__METHANOL_APP__) {
		const article = appArticleURL(request.url)
		// A potential route is not proof that it exists. Preserve the server's
		// status and standalone files for unfamiliar document URLs.
		if (article) {
			let known = index.has(article)
			const groups = manifestCache?.articleRevision
			if (!known && groups) {
				const cached = await matchCache(ASSETS_CACHE, article)
				if (cached) known = !(await articleVersion(article, groups, cached)).missing
			}
			if (known) return serveCachedFile(new Request(SHELL_URL), index.get(SHELL_URL), PAGES_CACHE)
		}
	}
	const normalizedKey = normalizeNavigationURL(new URL(request.url)).toString()
	const key = manifestKey(normalizedKey)
	const manifestRevision = index.get(key) ?? null
	const inManifest = index.has(key)

	if (inManifest) {
		const cached = await matchCache(PAGES_CACHE, normalizedKey)
		const shouldRevalidate = shouldRevalidateCached(cached, manifestRevision)
		if (cached && !shouldRevalidate) return cached
		if (cached && shouldRevalidate) {
			const fresh = await fetchWithCleanUrlFallback(event, request, {
				usePreload: isHtmlNavigation(request),
				allowNotOk: true
			})
			if (fresh && fresh.status === 200) {
				await putCache(PAGES_CACHE, normalizedKey, fresh.clone(), manifestRevision)
				return fresh
			}
			if (fresh && fresh.status === 404) {
				return serveNotFound()
			}
			if (fresh) return fresh
			return cached
		}
	}

	const fresh = await fetchWithCleanUrlFallback(event, request, {
		usePreload: isHtmlNavigation(request),
		allowNotOk: true
	})
	if (fresh && fresh.status === 200) {
		if (inManifest) {
			await putCache(PAGES_CACHE, normalizedKey, fresh.clone(), manifestRevision)
		}
		return fresh
	}
	if (fresh && fresh.status === 404) {
		return serveNotFound()
	}

	if (fresh) return fresh

	// A reader may have visited this article only through an in-place link.
	// Reassemble it from the cached payload and immutable layout on offline reload.
	if (__METHANOL_NAVIGATION__ && !__METHANOL_APP__ && index.has(key + '.bin')) {
		const payload = await matchCache(ASSETS_CACHE, key + '.bin')
		if (payload) {
			try {
				const article = JSON.parse(await decodeArticle(payload))
				const html = await expandArticle(article, withBase('/'), async path => {
					const layout = await matchCache(ASSETS_CACHE, path)
					return layout.text()
				})
				return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
			} catch {
				// Storage eviction can remove the matching layout independently.
				return serveOffline()
			}
		}
	}
	return serveOffline()
}

const serveCachedFile = async (request, manifestRevision, cacheName) => {
	const key = manifestKey(request.url)
	const cached = await matchCache(cacheName, key)
	if (__METHANOL_APP__ && Array.isArray(manifestRevision)) {
		const { revision, digest, missing } = await articleVersion(key, manifestRevision, cached)
		if (missing) return new Response(null, { status: 404 })
		manifestRevision = revision
		if (digest) {
			const bytes = await cached.clone().arrayBuffer()
			const hash = await crypto.subtle.digest('SHA-256', bytes)
			if (btoa(String.fromCharCode(...new Uint8Array(hash))) === digest) {
				// Promote locally so subsequent visits (even after a worker restart)
				// don't need this group's metadata again.
				await putCache(cacheName, key, cached, revision)
				return cached
			}
		}
	}
	const shouldRevalidate = shouldRevalidateCached(cached, manifestRevision)
	if (cached && !shouldRevalidate) return cached

	try {
		// A response may still be fresh in the HTTP cache after eviction from
		// Cache Storage. Don't stamp an old payload with the new group version.
		const validate = __METHANOL_APP__ && (cached || key.endsWith('.html.bin'))
		const res = await fetch(request, validate ? { cache: 'no-cache' } : undefined)
		if (res.status === 200) {
			// Some static hosts rewrite missing assets to the app shell.
			if (__METHANOL_APP__ && key.endsWith('.html.bin') && res.headers.get('Content-Type')?.toLowerCase().startsWith('text/html')) {
				return new Response(null, { status: 404 })
			}
			await putCache(cacheName, key, res.clone(), manifestRevision)
		}
		return res
	} catch {
		if (cached) return cached
		return new Response(null, { status: 503 })
	}
}

self.addEventListener('fetch', (event) => {
	const request = event.request
	if (!request || request.method !== 'GET') return
	let url = null
	try {
		url = new URL(request.url)
	} catch {
		return
	}
	if (url.origin !== self.location.origin) return

	event.respondWith(
		(async () => {
			try {
				const manifestKeyUrl = stripSearch(new URL(MANIFEST_URL, self.location.origin).toString()).toString()
				if (stripSearch(request.url).toString() === manifestKeyUrl) {
					return fetch(request)
				}
				if (isHtmlNavigation(request) || isPrefetch(request) ||
					(__METHANOL_NAVIGATION__ && url.pathname.endsWith('.html'))) {
					const index = await getManifestIndex().catch(() => new Map())
					return await handleNavigationRequest(event, request, index)
				}
				const index = await getManifestIndex().catch(() => new Map())
				const key = manifestKey(request.url)
				const article = __METHANOL_APP__ && key.startsWith(self.registration.scope) && key.endsWith('.html.bin')
				if (request.destination !== 'document' && (index.has(key) || (article && manifestCache?.articleRevision))) {
					return await serveCachedFile(request, index.get(key) ?? manifestCache.articleRevision, ASSETS_CACHE)
				}
			} catch {}
			return fetch(request)
		})()
	)
})

const DB_NAME = withBase(':methanol-pwa-warm-db')
const DB_STORE = 'kv'
const KEY_INDEX = 'warmIndex'
const KEY_MANIFEST = 'warmManifestHash'
const KEY_MANIFEST_DATA = 'warmManifestData'

function idbOpen() {
	return new Promise((resolve, reject) => {
		const req = indexedDB.open(DB_NAME, 1)
		req.onupgradeneeded = () => {
			const db = req.result
			if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE)
		}
		req.onsuccess = () => resolve(req.result)
		req.onerror = () => reject(req.error)
	})
}

async function idbGet(key) {
	const db = await idbOpen()
	try {
		return await new Promise((resolve, reject) => {
			const tx = db.transaction(DB_STORE, 'readonly')
			const store = tx.objectStore(DB_STORE)
			const req = store.get(key)
			req.onsuccess = () => resolve(req.result)
			req.onerror = () => reject(req.error)
		})
	} finally {
		db.close()
	}
}

async function idbSet(key, value) {
	const db = await idbOpen()
	try {
		await new Promise((resolve, reject) => {
			const tx = db.transaction(DB_STORE, 'readwrite')
			tx.oncomplete = () => resolve()
			tx.onabort = () => reject(tx.error)
			tx.objectStore(DB_STORE).put(value, key)
		})
	} finally {
		db.close()
	}
}

// Coalesce activation and messages, including on browsers without Web Locks.
let warming = null

function warmManifestResumable() {
	warming ??= withManifestLock(warmManifest).finally(() => {
		warming = null
	})
	return warming
}

async function warmManifest() {
	// An older worker may still receive a message after its successor installs.
	if (await idbGet(KEY_MANIFEST) !== MANIFEST_HASH) return
	const index = (await idbGet(KEY_INDEX)) ?? 0
	if (index < 0) return

	const manifest = await loadManifest().catch(() => null)
	if (!manifest) return
	const entries = manifest.entries.slice(manifest.installCount + index, manifest.warmCount)
	const { failedIndex } = await runConcurrentQueue(entries, {
		concurrency: Math.max(1, manifest.batchSize || DEFAULT_BATCH_SIZE),
		handler: async ({ url, revision }) => {
			const cacheName = url.endsWith('.html') ? PAGES_CACHE : ASSETS_CACHE
			const cached = await matchCache(cacheName, url)
			if (!shouldRevalidateCached(cached, revision)) return true

			const res = await fetch(url)
			if (res.status !== 200) return false
			return putCache(cacheName, url, res, revision)
		}
	})

	await idbSet(KEY_INDEX, failedIndex === null ? -1 : index + failedIndex)
}

self.addEventListener('message', (event) => {
	if (event.data?.type !== 'METHANOL_WARM_MANIFEST') return
	event.waitUntil(warmManifestResumable())
})
