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

import { hashMd5, mapConcurrent, walkFiles } from './files.js'
import { createHash } from 'node:crypto'
import { existsSync } from 'fs'
import { mkdir, readFile, writeFile } from 'fs/promises'
import { resolve } from 'path'
import picomatch from 'picomatch'
import { htmlFileForRoute } from './base.js'
import { state } from './state.js'
import { resolveBasePrefix } from './config.js'

const DEFAULT_PRECACHE = {
	include: ['**/*.{html,js,css,ico,png,svg,webp,jpg,jpeg,gif,woff,woff2,ttf}'],
	exclude: ['**/*.map', '**/pagefind/**'],
	priority: null,
	limit: null,
	batchSize: null
}

const DEFAULT_INSTALL_PRIORITY_MAX = 2
const ARTICLE_GROUP_COUNT = 32
const ENTRY_PAGES = ['index.html', '404.html', 'offline.html']
const TEXT_EXTS = new Set([
	'.css',
	'.js',
	'.mjs',
	'.json',
	'.txt',
	'.xml',
	'.webmanifest'
])
const BINARY_EXTS = new Set([
	'.png',
	'.jpg',
	'.jpeg',
	'.gif',
	'.webp',
	'.avif',
	'.svg',
	'.ico',
	'.bmp',
	'.woff',
	'.woff2',
	'.ttf',
	'.otf',
	'.eot',
	'.mp3',
	'.wav',
	'.ogg',
	'.mp4',
	'.webm',
	'.pdf'
])

const normalizeList = (value, fallback) => {
	if (Array.isArray(value)) return value.filter(Boolean)
	if (typeof value === 'string') return [value]
	return fallback
}

export const resolvePwaOptions = (input) => {
	if (input === true) {
		return { enabled: true, options: { precache: { ...DEFAULT_PRECACHE } } }
	}
	if (input && typeof input === 'object') {
		const precache = resolvePrecacheOptions(input.precache)
		return { enabled: true, options: { ...input, precache } }
	}
	if (input === false) {
		return { enabled: false, options: null }
	}
	return { enabled: false, options: null }
}

export const resolvePrecacheOptions = (input) => {
	const precache = input && typeof input === 'object' ? input : {}
	return {
		include: normalizeList(precache.include, DEFAULT_PRECACHE.include),
		exclude: normalizeList(precache.exclude, DEFAULT_PRECACHE.exclude),
		priority: Array.isArray(precache.priority) ? precache.priority : DEFAULT_PRECACHE.priority,
		limit: Number.isFinite(precache.limit) && precache.limit >= 0 ? precache.limit : null,
		batchSize: Number.isFinite(precache.batchSize) && precache.batchSize > 0
			? Math.floor(precache.batchSize)
			: null
	}
}

const joinBase = (prefix, value) => {
	if (!prefix) return value
	if (value === prefix || value.startsWith(`${prefix}/`)) return value
	return `${prefix}${value}`
}

const isRootOrAssets = (relativePath) => {
	if (relativePath.startsWith('assets/')) return true
	return !relativePath.includes('/')
}

const getExtension = (relativePath) => {
	const index = relativePath.lastIndexOf('.')
	if (index === -1) return ''
	return relativePath.slice(index).toLowerCase()
}

const isTextAsset = (relativePath) => TEXT_EXTS.has(getExtension(relativePath))
const isBinaryAsset = (relativePath) => BINARY_EXTS.has(getExtension(relativePath))

const resolveDefaultPriority = (relativePath) => {
	const lower = relativePath.toLowerCase()
	if (lower === 'offline.html' || lower === '404.html') return 0
	if (relativePath.startsWith('assets/') && isTextAsset(relativePath)) return 0
	if (lower.endsWith('.html')) return 1
	if (isBinaryAsset(relativePath)) return 3
	if (isTextAsset(relativePath)) return 2
	if (isRootOrAssets(relativePath)) return 2
	return 3
}

const resolvePriorityBuckets = (priority) => {
	if (!Array.isArray(priority) || priority.length === 0) return null
	const buckets = []
	for (const entry of priority) {
		if (typeof entry === 'function') {
			buckets.push(entry)
			continue
		}
		if (typeof entry === 'string' || Array.isArray(entry)) {
			const matcher = picomatch(entry)
			buckets.push((item) => matcher(item.path))
			continue
		}
		if (entry && typeof entry === 'object') {
			if (typeof entry.test === 'function') {
				buckets.push(entry.test)
				continue
			}
			const match = entry.match || entry.include
			if (typeof match === 'string' || Array.isArray(match)) {
				const matcher = picomatch(match)
				buckets.push((item) => matcher(item.path))
			}
		}
	}
	return buckets.length ? buckets : null
}

const resolvePriority = (relativePath, buckets) => {
	if (!buckets || !buckets.length) return resolveDefaultPriority(relativePath)
	const item = { path: relativePath }
	for (let i = 0; i < buckets.length; i += 1) {
		try {
			if (buckets[i](item)) return i
		} catch {}
	}
	return buckets.length
}

export const writeWebManifest = async ({ distDir, options }) => {
	if (!options) return null
	const manifest = {
		name: state.SITE_NAME,
		short_name: state.SITE_NAME,
		...(options.manifest || {})
	}
	const outPath = resolve(distDir, 'manifest.webmanifest')
	await writeFile(outPath, JSON.stringify(manifest, null, 2))
	return outPath
}

export const collectPrecacheFiles = async (distDir, include, exclude) => {
	// Picomatch ORs arrays. A negative include must veto every positive
	// match, regardless of order. A leading !(...) is an extglob instead.
	const positive = []
	const excludedFiles = []
	const excludedTrees = []
	for (const [patterns, excluding] of [[include, false], [exclude, true]]) {
		for (const pattern of patterns) {
			const { negated, prefix, tokens } = picomatch.scan(pattern, { tokens: true })
			const negative = negated && prefix.startsWith('!')
			if (!excluding && !negative) {
				positive.push(pattern)
				continue
			}
			// A literal directory name or trailing ** excludes its subtree.
			// assets/* must still allow deeper files under assets/icons/.
			const last = tokens.at(-1)
			const exclusions = !last.isGlob || last.value === '**' ? excludedTrees : excludedFiles
			exclusions.push(negative ? pattern.slice(1) : pattern)
		}
	}
	if (!positive.length) return []
	const matches = picomatch(positive, { nonegate: true })
	const excluded = picomatch(excludedFiles, { dot: true })
	const prune = picomatch(excludedTrees, { dot: true })
	const files = []
	await walkFiles(distDir, {
		ignore: ({ relativePath }) => prune(relativePath),
		onFile({ relativePath }) {
			if (matches(relativePath) && !excluded(relativePath)) files.push(relativePath)
		}
	})
	return files.sort()
}

export const buildPrecacheManifest = async ({ distDir, options }) => {
	if (!options) return null
	const precache = resolvePrecacheOptions(options.precache)
	const basePrefix = resolveBasePrefix()
	const buckets = resolvePriorityBuckets(precache.priority)
	const inPlace = state.NAVIGATION !== 'static'
	const entryFiles = new Set(ENTRY_PAGES)
	if (state.NAVIGATION === 'app') {
		for (const page of ENTRY_PAGES) entryFiles.add(page + '.bin')
	}
	const include = inPlace ? [...precache.include, 'assets/navigation/*.{txt,json}', '**/*.html.bin'] : precache.include
	const exclude = [...precache.exclude, 'precache-manifest.json', 'sw.js']
	if (state.NAVIGATION === 'app') exclude.push('assets/revisions/**')
	const files = await collectPrecacheFiles(distDir, include, exclude)
	const entries = (await mapConcurrent(files, 32, async (file) => {
		const fsPath = resolve(distDir, file)
		if (!existsSync(fsPath)) return null
		const content = await readFile(fsPath)
		const url = joinBase(basePrefix, `/${file}`)
		const priority = resolvePriority(file, buckets)
		const lazy = inPlace && !entryFiles.has(file) &&
			(file.endsWith('.html') || file.endsWith('.html.bin'))
		// The worker can compare a cached response with this digest using Web Crypto.
		const revision = state.NAVIGATION === 'app' && lazy && file.endsWith('.html.bin')
			? createHash('sha256').update(content).digest('base64')
			: hashMd5(content)
		return { url, revision, priority, lazy }
	})).filter(Boolean)
	const revisions = new Map()
	const manifest = createPrecacheManifest(entries, precache, state.NAVIGATION, state.PAGES_CONTEXT?.pagesAll, revisions)
	if (revisions.size) {
		const dir = resolve(distDir, 'assets/revisions')
		await mkdir(dir, { recursive: true })
		await Promise.all(Array.from(revisions, ([hash, json]) => writeFile(resolve(dir, hash + '.json'), json)))
	}
	const manifestPath = resolve(distDir, 'precache-manifest.json')
	await writeFile(manifestPath, JSON.stringify(manifest, null, 2))
	return { manifestPath, manifestHash: manifest.hash }
}

export const createPrecacheManifest = (entries, precache, navigation, pages, revisions) => {
	// mapConcurrent preserves the sorted filenames within each priority.
	entries.sort((a, b) => a.lazy - b.lazy || a.priority - b.priority)
	if (precache.limit && entries.length > precache.limit) {
		entries.length = precache.limit
	}
	let compact = false
	if (navigation === 'app' && pages) {
		// Keep the explicit list when a limit or exclusion selects only part of the site.
		const selected = new Set(entries.map(entry => entry.url))
		compact = pages.every(page => selected.has('/' + htmlFileForRoute(page.routeHref) + '.bin'))
	}
	// Partition by URL, independent of page order and count. Adding or deleting
	// a page changes only its group. Only the group hashes travel at install.
	const groups = []
	const files = []
	for (const { url, revision, lazy } of entries) {
		if (compact && lazy && url.endsWith('.html.bin')) {
			const path = new URL(url, 'http://methanol').pathname
			const group = createHash('sha256').update(path).digest()[0] % ARTICLE_GROUP_COUNT
			groups[group] ??= {}
			groups[group][path] = revision
		} else files.push({ url, revision })
	}
	const articleRevision = groups.length ? Array.from({ length: ARTICLE_GROUP_COUNT }, (_, i) => {
		if (!groups[i]) return null
		const json = JSON.stringify(groups[i])
		const hash = hashMd5(json)
		revisions?.set(hash, json)
		return hash
	}) : undefined
	const manifestBody = {
		entries: files,
		installCount: entries.filter(entry => !entry.lazy && entry.priority <= DEFAULT_INSTALL_PRIORITY_MAX).length,
		...(navigation !== 'static' && { warmCount: entries.filter(entry => !entry.lazy).length }),
		...(articleRevision && { articleRevision }),
		batchSize: precache.batchSize
	}
	return { ...manifestBody, hash: hashMd5(JSON.stringify(manifestBody)) }
}

export const patchServiceWorker = async ({ distDir, manifestHash }) => {
	if (!manifestHash) return false
	const swPath = resolve(distDir, 'sw.js')
	if (!existsSync(swPath)) return false
	const raw = await readFile(swPath, 'utf-8')
	if (!raw.includes('__METHANOL_MANIFEST_HASH__')) return false
	const next = raw.replace(/__METHANOL_MANIFEST_HASH__/g, manifestHash)
	if (next !== raw) {
		await writeFile(swPath, next)
	}
	return true
}
