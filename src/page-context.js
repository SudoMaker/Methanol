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

import { resolve, join, posix } from 'node:path'
import { state } from './state.js'
import { hashMd5 } from './files.js'
import { HTMLRenderer } from './renderer.js'
import { createSite, withBase } from './config.js'

const collectLanguagesFromPages = (pages = []) => {
	const languages = new Map()
	for (const page of pages) {
		if (!page.isIndex) continue
		const label = page.frontmatter?.lang
		if (label == null || label === '') continue
		const routePath = page.routePath || '/'
		const frontmatterCode = page.frontmatter?.langCode
		const code =
			typeof frontmatterCode === 'string' && frontmatterCode.trim()
				? frontmatterCode.trim()
				: routePath === '/'
					? null
					: routePath.replace(/^\/+/, '')
		languages.set(routePath, {
			routePath,
			routeHref: withBase(routePath),
			label: String(label),
			code: code || null
		})
	}
	return Array.from(languages.values()).sort((a, b) => a.routePath.localeCompare(b.routePath))
}

const normalizeRoutePath = (value) => {
	if (!value) return '/'
	let normalized = value
	if (!normalized.startsWith('/')) {
		normalized = `/${normalized}`
	}
	normalized = normalized.replace(/\/{2,}/g, '/')
	if (normalized === '/') return '/'
	if (normalized.endsWith('/')) {
		return normalized.replace(/\/+$/, '/')
	}
	return normalized
}

const stripTrailingSlash = (value) => {
	if (!value || value === '/') return '/'
	return value.replace(/\/+$/, '')
}

const toRoutePrefix = (value) => {
	const normalized = normalizeRoutePath(value)
	const stripped = stripTrailingSlash(normalized)
	return stripped === '/' ? '' : stripped
}

const resolveLanguageForRoute = (languages = [], routePath = '/') => {
	if (!languages.length) return null
	const normalizedRoute = normalizeRoutePath(routePath)
	let best = null
	let bestLength = -1
	let rootLanguage = null
	for (const lang of languages) {
		const base = normalizeRoutePath(lang.routePath)
		const basePrefix = toRoutePrefix(base)
		if (!base) continue
		if (base === '/') {
			rootLanguage = lang
			continue
		}
		if (normalizedRoute === base || (basePrefix && normalizedRoute.startsWith(`${basePrefix}/`))) {
			if (basePrefix.length > bestLength) {
				best = lang
				bestLength = basePrefix.length
			}
		}
	}
	return best || rootLanguage
}

const stripRootPrefix = (value, rootDir) => {
	if (!rootDir || !value) return value
	if (value === rootDir) return ''
	if (value.startsWith(`${rootDir}/`)) {
		return value.slice(rootDir.length + 1)
	}
	return value
}

const buildPagesTree = (pages, options = {}) => {
	const rootPath = normalizeRoutePath(options.rootPath || '/')
	const rootPrefix = toRoutePrefix(rootPath)
	const rootDir = rootPrefix ? rootPrefix.replace(/^\/+/, '') : ''
	const rootSegments = rootDir ? rootDir.split('/') : []
	const buildDirRoutePath = (dir) => {
		const localPath = dir ? `/${dir}/` : '/'
		if (!rootPrefix) return normalizeRoutePath(localPath)
		return normalizeRoutePath(`${rootPrefix}${localPath}`)
	}
	const resolveDirFsPath = (dir) => {
		if (!rootDir) return resolve(state.PAGES_DIR, dir)
		return resolve(state.PAGES_DIR, join(rootDir, dir))
	}
	const isUnderRoot = (page) => {
		if (!rootDir) return true
		return page.routePath === rootPath || (rootPrefix && page.routePath.startsWith(`${rootPrefix}/`))
	}
	const treePages = pages
		.filter((page) => isUnderRoot(page))
		.map((page) => {
			const originalDir = page.dir
			if (!rootDir) return { ...page, originalDir }
			const relativePath = stripRootPrefix(page.relativePath, rootDir)
			const dir = stripRootPrefix(page.dir, rootDir)
			const segments = page.segments.slice(rootSegments.length)
			const depth = segments.length
			return {
				...page,
				originalDir,
				relativePath,
				dir,
				segments,
				depth
			}
		})
	const root = []
	const dirs = new Map()
	const getDirNode = (path, name, depth) => {
		if (dirs.has(path)) return dirs.get(path)
		const dir = {
			type: 'directory',
			name,
			path: resolveDirFsPath(path),
			children: [],
			depth,
			routePath: buildDirRoutePath(path),
			routeHref: null,
			title: null,
			weight: null,
			date: null,
			isRoot: false,
			hidden: false,
			hiddenByFrontmatter: false
		}
		dirs.set(path, dir)
		return dir
	}
	for (const page of treePages) {
		const isRootIndex = page.isRoot && page.isIndex
		const promoteRoot = rootPath === '/' && isRootIndex && page.routePath !== '/'
		const parts = page.relativePath.split('/')
		parts.pop()
		let cursor = root
		let currentPath = ''
		if (!promoteRoot) {
			for (const part of parts) {
				currentPath = currentPath ? `${currentPath}/${part}` : part
				const dir = getDirNode(currentPath, part, currentPath.split('/').length)
				if (!cursor.includes(dir)) {
					cursor.push(dir)
				}
				cursor = dir.children
			}
		}
		const dirPath = page.dir || ''
		if (page.isIndex && dirPath && !page.isRoot) {
			const dir = getDirNode(dirPath, dirPath.split('/').pop() || '', dirPath ? dirPath.split('/').length : 0)
			dir.routePath = page.routePath
			dir.routeHref = page.routeHref
			dir.title = page.title
			dir.weight = page.weight ?? null
			dir.date = page.date ?? null
			dir.isRoot = page.isRoot || false
			dir.hidden = page.hidden || false
			dir.hiddenByFrontmatter = page.hiddenByFrontmatter || false
			dir.page = page
			continue
		}
		cursor.push({
			type: 'page',
			...page
		})
	}
	const compareNodes = (a, b, level = 0) => {
		if (a?.routePath === '/' && b?.routePath !== '/') return -1
		if (b?.routePath === '/' && a?.routePath !== '/') return 1
		if (a?.isIndex && !b?.isIndex) return -1
		if (b?.isIndex && !a?.isIndex) return 1
		if (level === 0 && a?.type !== b?.type) {
			return a.type === 'page' ? -1 : 1
		}
		const weightA = Number.isFinite(a.weight) ? a.weight : null
		const weightB = Number.isFinite(b.weight) ? b.weight : null
		if (weightA != null || weightB != null) {
			if (weightA == null) return 1
			if (weightB == null) return -1
			if (weightA !== weightB) return weightA - weightB
		}
		const dateA = a.date ? new Date(a.date).valueOf() : null
		const dateB = b.date ? new Date(b.date).valueOf() : null
		if (dateA != null || dateB != null) {
			if (dateA == null) return 1
			if (dateB == null) return -1
			if (dateA !== dateB) return dateB - dateA
		}
		const labelA = (a.title || a.name || '').toLowerCase()
		const labelB = (b.title || b.name || '').toLowerCase()
		if (labelA < labelB) return -1
		if (labelA > labelB) return 1
		return 0
	}
	const sortTree = (nodes, level = 0) => {
		nodes.sort((a, b) => compareNodes(a, b, level))
		for (const node of nodes) {
			if (node.type === 'directory') {
				sortTree(node.children, level + 1)
			}
		}
	}
	sortTree(root)
	return root
}

const parentRoute = route => {
	const parent = posix.dirname(route)
	return parent === '/' ? '/' : parent + '/'
}

const resolveRootPath = (routePath, pagesByRoute) => {
	const path = normalizeRoutePath(routePath)
	let dir = path.endsWith('/') ? path : parentRoute(path)
	while (dir !== '/' && !pagesByRoute.get(dir)?.isRoot) dir = parentRoute(dir)
	return dir
}

const buildNavSequence = (nodes, pagesByRoute) => {
	const result = []
	const seen = new Set()
	const addEntry = (entry) => {
		if (!entry.routePath) return
		const key = entry.path || entry.routePath
		if (seen.has(key)) return
		seen.add(key)
		result.push(entry)
	}
	const walk = (items = []) => {
		for (const node of items) {
			if (node.type === 'directory') {
				if (node.routePath) {
					const page = pagesByRoute.get(node.routePath) || node.page || null
					if (page) addEntry(page)
				}
				if (node.children?.length) {
					walk(node.children)
				}
				continue
			}
			if (node.type === 'page') {
				const page = pagesByRoute.get(node.routePath) || node
				addEntry(page)
			}
		}
	}
	walk(nodes)
	return result
}

export const createPagesContextFromPages = ({
	pages: pagesAll,
	excludedRoutes,
	excludedDirs,
	htmlByRoute = new Map(),
	derivedTitles = new Map()
}) => {
	const pagesByRoute = new Map(pagesAll.map(page => [page.routePath, page]))
	const resolveHiddenAncestor = (routePath) => {
		let cursor = parentRoute(routePath)
		while (cursor && cursor !== '/') {
			const page = pagesByRoute.get(cursor)
			if (page?.isIndex && page?.hidden) {
				return cursor
			}
			cursor = parentRoute(cursor)
		}
		return null
	}
	for (const page of pagesAll) {
		const nearestHidden = resolveHiddenAncestor(page.routePath)
		page.hiddenByParent = nearestHidden
		page.hiddenByParents = Boolean(nearestHidden)
	}
	const isSpecialPage = (page) => page?.routePath === '/404' || page?.routePath === '/offline'
	const listForNavigation = pagesAll.filter(
		(page) => !(isSpecialPage(page) && page.hidden !== false)
	)
	const routeExcludes = excludedRoutes || new Set()
	const dirExcludes = excludedDirs || new Set()
	const getPageByRoute = (routePath) => pagesByRoute.get(routePath) || null
	// Root membership does not change when workers publish titles and TOCs.
	const scopedPages = new Map([['/', []]])
	for (const page of listForNavigation) {
		const root = resolveRootPath(page.routePath, pagesByRoute)
		if (!scopedPages.has(root)) scopedPages.set(root, [])
		scopedPages.get(root).push(page)
		if (root !== '/' && root === page.routePath) scopedPages.get('/').push(page)
	}

	const treeByRoot = new Map()
	const navSequenceByRoot = new Map()
	const getPagesTree = (routePath = '/') => {
		const rootPath = resolveRootPath(routePath, pagesByRoute)
		if (!treeByRoot.has(rootPath)) {
			treeByRoot.set(rootPath, buildPagesTree(scopedPages.get(rootPath) || [], { rootPath }))
		}
		return treeByRoot.get(rootPath)
	}

	const getNavSequence = (routePath) => {
		const root = resolveRootPath(routePath, pagesByRoute)
		if (!navSequenceByRoot.has(root)) {
			const entries = buildNavSequence(getPagesTree(routePath), pagesByRoute)
			const byRoute = new Map(entries.map((entry, index) => [entry.routePath, index]))
			navSequenceByRoot.set(root, { entries, byRoute })
		}
		return navSequenceByRoot.get(root)
	}
	const notFound = pagesByRoute.get('/404') || null
	const excludedDirPaths = new Set(Array.from(dirExcludes).map((dir) => `/${dir}`))
	// A worker renders each shared tree once, even for thousands of pages.
	const fragments = new Map()
	const shared = new Map()
	const pagesContext = {
		fragments,
		async sharedMarkup(key, render) {
			if (shared.has(key)) return shared.get(key)
			const html = HTMLRenderer.serialize(await render())
			const name = `assets/navigation/${hashMd5(html)}.txt`
			fragments.set(name, html)
			const href = withBase('/' + name)
			shared.set(key, href)
			return href
		},
		pages: listForNavigation,
		pagesAll,
		pagesByRoute,
		getPageByRoute,
		pagesTree: getPagesTree(),
		getPagesTree,
		htmlByRoute,
		derivedTitleCache: derivedTitles,
		setDerivedTitle: (page) => {
			const title = page.frontmatter.title == null ? page.title : null
			derivedTitles.set(page.path, { title, toc: page.toc })
		},
		applyUpdates: (updates) => {
			for (const { id, title, toc } of updates) {
				const page = pagesAll[id]
				page.title = title
				page.toc = toc
				pagesContext.setDerivedTitle(page)
			}
			pagesContext.refreshPagesTree()
		},
		refreshPagesTree: () => {
			treeByRoot.clear()
			navSequenceByRoot.clear()
			pagesContext.pagesTree = getPagesTree()
		},
		getSiblings: (routePath) => {
			const { entries: sequence, byRoute } = getNavSequence(routePath)
			const index = byRoute.get(routePath)
			if (index == null) return { prev: null, next: null }
			const normalizedRoutePath = normalizeRoutePath(routePath)
			const isUnderRoute = (routeValue, baseValue) => {
				if (!routeValue || !baseValue) return false
				const route = normalizeRoutePath(routeValue)
				const base = normalizeRoutePath(baseValue)
				if (stripTrailingSlash(route) === stripTrailingSlash(base)) return true
				const basePrefix = base.endsWith('/') ? base : `${base}/`
				return route.startsWith(basePrefix)
			}
			const isVisible = (entry) => {
				if (!entry) return false
				if (entry.isRoot) return !entry.hidden || routePath.startsWith(entry.routePath)
				if (entry.hidden) {
					return isUnderRoute(normalizedRoutePath, entry.routePath)
				}
				const entryHiddenRoot = entry.hiddenByParent
				if (entryHiddenRoot && !isUnderRoute(normalizedRoutePath, entryHiddenRoot)) {
					return false
				}
				return true
			}
			let prevIndex = index - 1
			while (prevIndex >= 0 && !isVisible(sequence[prevIndex])) {
				prevIndex -= 1
			}
			let nextIndex = index + 1
			while (nextIndex < sequence.length && !isVisible(sequence[nextIndex])) {
				nextIndex += 1
			}
			const toNavEntry = (entry) => {
				if (!entry) return null
				return {
					routePath: entry.routePath,
					routeHref: entry.routeHref,
					title: entry.title || entry.name || entry.routePath,
					path: entry.path || null
				}
			}
			return {
				prev: toNavEntry(sequence[prevIndex] || null),
				next: toNavEntry(sequence[nextIndex] || null)
			}
		},
		refreshLanguages: () => {
			pagesContext.languages = collectLanguagesFromPages(pagesAll)
		},
		excludedRoutes: routeExcludes,
		excludedDirs: dirExcludes,
		excludedDirPaths,
		notFound,
		languages: collectLanguagesFromPages(pagesAll),
		getLanguageForRoute: (routePath) => resolveLanguageForRoute(pagesContext.languages, routePath),
		site: createSite()
	}
	return pagesContext
}
