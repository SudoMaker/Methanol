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

import matter from 'gray-matter'
import { readdir, readFile, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { resolve, join, relative, posix } from 'node:path'
import { availableParallelism } from 'node:os'
import { state } from './state.js'
import { withBase } from './config.js'
import { createPagesContextFromPages } from './page-context.js'
import { htmlFileForRoute, isIgnoredEntry, isPageFile, routeFromRelativePath } from './routes.js'
import { normalizePath } from './path-utils.js'
import { mapConcurrent } from './files.js'

const PAGE_IO_CONCURRENCY = Math.min(32, Math.max(4, availableParallelism() * 2))
const pageMetadataCache = new Map()
const pageDerivedCache = new Map()

const parseFrontmatter = (raw) => {
	const parsed = matter(raw)
	const data = { ...(parsed.data || {}) }
	if (data.excerpt == null && data.description != null) {
		data.excerpt = data.description
	}
	if (data.description == null && data.excerpt != null) {
		data.description = data.excerpt
	}
	const content = parsed.content ?? ''
	return {
		data,
		content,
		matter: parsed.matter ?? null
	}
}

const parsePageMetadata = async (path) => {
	const raw = await readFile(path, 'utf-8')
	const { data: frontmatter, content, matter } = parseFrontmatter(raw)
	const title = frontmatter.title
	return {
		content,
		frontmatter,
		matter,
		title
	}
}

const parseWeight = (value) => {
	if (value == null || value === '') return null
	const parsed = Number(value)
	return Number.isFinite(parsed) ? parsed : null
}

const parseDate = (value) => {
	if (!value) return null
	const date = new Date(value)
	return Number.isNaN(date.valueOf()) ? null : date.toISOString()
}

// Markdown and standalone HTML share one walk and the same ignored directories.
const walkPages = async (dir, files) => {
	const entries = await readdir(dir, { withFileTypes: true })
	const directories = []
	for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
		if (isIgnoredEntry(entry.name)) continue
		const path = join(dir, entry.name)
		if (path === state.DIST_DIR || path === state.INTERMEDIATE_DIR) continue
		if (entry.isDirectory() || (entry.isSymbolicLink() && (await stat(path)).isDirectory())) {
			directories.push(path)
		} else if (isPageFile(entry.name)) {
			files.push(path)
		}
	}
	for (const path of directories) await walkPages(path, files)
}

export const buildPageEntry = async ({ path, pagesDir, source, refresh = false }) => {
	const relPath = normalizePath(relative(pagesDir, path))
	const routePath = routeFromRelativePath(relPath)
	const { name: baseName, dir } = posix.parse(relPath)
	const dirName = posix.basename(dir)
	const isIndex = baseName === 'index'
	const segments = routePath.split('/').filter(Boolean)
	const stats = await stat(path)
	// Date-valued fs fields round sub-millisecond times differently across
	// runtimes. Use the same millisecond precision for metadata and sorting.
	const updatedAt = new Date(Math.round(stats.mtimeMs)).toISOString()
	const cached = pageMetadataCache.get(path)
	let metadata = null
	if (!refresh && cached && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size) {
		metadata = cached.metadata
	} else {
		metadata = await parsePageMetadata(path)
		pageDerivedCache.delete(path)
		pageMetadataCache.set(path, { mtimeMs: stats.mtimeMs, size: stats.size, metadata })
	}
	const derived = pageDerivedCache.get(path)
	const exclude = Boolean(metadata.frontmatter?.exclude)
	const frontmatterHidden = metadata.frontmatter?.hidden
	const hiddenByFrontmatter = frontmatterHidden === true
	const isNotFoundPage = routePath === '/404'
	const isOfflinePage = routePath === '/offline'
	const isSpecialPage = isNotFoundPage || isOfflinePage
	const isSiteRoot = routePath === '/'
	const frontmatterIsRoot = Boolean(metadata.frontmatter?.isRoot)
	const hidden = frontmatterHidden === false ? false : hiddenByFrontmatter || isSpecialPage || frontmatterIsRoot
	return {
		routePath,
		routeHref: withBase(routePath),
		path,
		source,
		relativePath: relPath,
		name: baseName,
		dir,
		segments,
		depth: segments.length,
		isIndex,
		title: metadata.title || derived?.title || (baseName === 'index' ? (dirName || 'Home') : baseName),
		weight: parseWeight(metadata.frontmatter?.weight),
		date: parseDate(metadata.frontmatter?.date) || updatedAt,
		isRoot: isSiteRoot || frontmatterIsRoot,
		hidden,
		hiddenByFrontmatter,
		exclude,
		content: metadata.content,
		frontmatter: metadata.frontmatter,
		toc: derived?.toc || null,
		matter: metadata.matter ?? null,
		stats: {
			size: stats.size,
			createdAt: new Date(Math.round(stats.birthtimeMs)).toISOString(),
			updatedAt
		}
	}
}

const collectPagesFromDir = async (pagesDir, source, htmlByRoute) => {
	if (!pagesDir || !existsSync(pagesDir)) return []
	const files = []
	await walkPages(pagesDir, files)
	const markdown = []
	for (const path of files) {
		if (path.endsWith('.html')) {
			if (htmlByRoute) {
				const route = routeFromRelativePath(normalizePath(relative(pagesDir, path)))
				htmlByRoute.set(route, path)
			}
		} else {
			markdown.push(path)
		}
	}
	return mapConcurrent(markdown, PAGE_IO_CONCURRENCY, (path) => buildPageEntry({ path, pagesDir, source }))
}

const collectPages = async () => {
	const htmlByRoute = new Map()
	const [userPages, themePages] = await Promise.all([
		collectPagesFromDir(state.PAGES_DIR, 'user', htmlByRoute),
		collectPagesFromDir(state.THEME_PAGES_DIR, 'theme')
	])
	const assertUniqueRoutes = (pages, source) => {
		const routes = new Map()
		for (const page of pages) {
			const existing = routes.get(page.routePath)
			if (existing) {
				throw new Error(`Duplicate ${source} page route "${page.routePath}": ${existing.path} and ${page.path}`)
			}
			routes.set(page.routePath, page)
		}
	}
	assertUniqueRoutes(userPages, 'user')
	assertUniqueRoutes(themePages, 'theme')
	const userRoutes = new Set([...htmlByRoute.keys(), ...userPages.map(page => page.routePath)])
	const pages = [...userPages, ...themePages.filter((page) => !userRoutes.has(page.routePath))]
	const excludedDirs = new Set(pages.filter((page) => page.exclude && page.isIndex && page.dir).map((page) => page.dir))
	const isUnderExcludedDir = (dir) => {
		if (!dir) return false
		const parts = dir.split('/')
		for (let i = 1; i <= parts.length; i++) {
			const candidate = parts.slice(0, i).join('/')
			if (excludedDirs.has(candidate)) {
				return true
			}
		}
		return false
	}
	const excludedRoutes = new Set(pages.filter((page) => page.exclude).map((page) => page.routePath))
	const filteredPages = pages.filter((page) => {
		if (page.exclude) return false
		if (isUnderExcludedDir(page.dir)) return false
		return true
	})
	for (const page of pages) htmlByRoute.delete(page.routePath)
	for (const route of htmlByRoute.keys()) {
		if (isUnderExcludedDir(posix.dirname(htmlFileForRoute(route)))) htmlByRoute.delete(route)
	}
	return { pages: filteredPages, excludedRoutes, excludedDirs, htmlByRoute }
}

const buildIndexFallback = (pages, siteName) => {
	const isSpecialPage = (page) => page?.routePath === '/404' || page?.routePath === '/offline'
	const visiblePages = pages
		.filter(
			(page) =>
				page.routePath !== '/' &&
				(!(isSpecialPage(page)) || page.hidden === false)
		)
		.sort((a, b) => a.routePath.localeCompare(b.routePath))

	const lines = [
		`# ${siteName || 'Methanol Site'}`,
		'',
		'No `index.md` or `index.mdx` found in your pages directory.',
		'',
		'## Pages'
	]

	if (!visiblePages.length) {
		lines.push('', 'No pages found yet.')
		return lines.join('\n')
	}

	lines.push('')
	for (const page of visiblePages) {
		const label = page.title || page.routePath
		lines.push(`- [${label}](${encodeURI(page.routePath)})`)
	}

	return lines.join('\n')
}

export const buildPagesContext = async () => {
	const collected = await collectPages()
	const { pages, excludedRoutes, htmlByRoute } = collected
	if (!pages.some((page) => page.routePath === '/') && !htmlByRoute.has('/')) {
		const content = buildIndexFallback(pages, state.SITE_NAME)
		pages.unshift({
			routePath: '/',
			routeHref: withBase('/'),
			path: resolve(state.PAGES_DIR, 'index.md'),
			relativePath: 'index.md',
			name: 'index',
			dir: '',
			segments: [],
			depth: 0,
			isIndex: true,
			title: state.SITE_NAME || 'Methanol Site',
			weight: null,
			date: null,
			isRoot: false,
			hidden: false,
			content,
			frontmatter: {},
			matter: null,
			stats: { size: content.length, createdAt: null, updatedAt: null },
			createdAt: null,
			updatedAt: null
		})
		if (excludedRoutes?.has('/')) {
			excludedRoutes.delete('/')
		}
	}

	return createPagesContextFromPages({ ...collected, derivedTitles: pageDerivedCache })
}
