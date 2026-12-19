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

import { existsSync } from 'fs'
import { readFile } from 'fs/promises'
import { resolve, dirname, extname, join, basename, relative } from 'path'
import { containsPath, hashMd5 } from './files.js'
import chokidar from 'chokidar'
import fg from 'fast-glob'
import { state } from './state.js'
import { resolveUserRsbuildConfig, resolveBasePrefix, withBase } from './config.js'
import {
	registerSiteComponents,
	buildComponentEntry,
	invalidateRegistryEntry,
	bumpComponentImportNonce,
	isComponentFile,
	isClientComponent,
	COMPONENT_EXTENSIONS
} from './components.js'
import { buildPagesContext, buildPageEntry } from './pages.js'
import { requestPath, routePathFromFile, routesForRequest, isIgnoredEntry } from './routes.js'
import { compilePageMdx, renderHtml } from './mdx.js'
import { DevErrorPage } from './templates/error-page.jsx'
import { HTMLRenderer } from './renderer.js'
import { createSiteBundler } from './bundle.js'
import { createAssetManifest } from './asset-manifest.js'
import { preparePublicAssets, updateAsset } from './public-assets.js'
import { createBuildWorkers } from './workers/build-pool.js'
import { virtualModuleDir } from './client/virtual-module/assets.js'
import { scanRenderedHtml, rewriteHtmlContent, createRewriteResources } from './html/worker-html.js'
import { style } from './logger.js'

const DEV_ENTRY_PATTERN = '**/*.{js,mjs,cjs,ts,mts,cts,jsx,tsx,css,svg,png,jpg,jpeg,gif,webp,avif,ico,woff,woff2,ttf,otf,eot,mp3,mp4,webm,wav,ogg,pdf}'
const DEV_ENTRY_IGNORE = [
	'**/node_modules/**',
	'.methanol/entries/**',
	'.methanol/html/**',
	'.methanol/virtual/**',
	'.methanol/assets-entry.js'
]

const entryNameFor = (value) => `source-${hashMd5(value).slice(0, 12)}`

const collectDevEntries = async () => {
	const records = []
	const byPublicPath = new Set()
	const add = (fsPath, publicPath, kind = null, entryName = null) => {
		if (!fsPath || !publicPath || byPublicPath.has(publicPath)) return
		byPublicPath.add(publicPath)
		const name = entryName || entryNameFor(fsPath)
		records.push({
			entryName: name,
			fsPath,
			publicPath,
			manifestKey: publicPath.replace(/^\//, ''),
			kind: kind || (() => {
				const extension = extname(fsPath).toLowerCase()
				if (extension === '.css') return 'style'
				if (/^\.(?:[cm]?[jt]sx?)$/.test(extension)) return 'script'
				return 'asset'
			})()
		})
	}

	add(resolve(virtualModuleDir, 'inject.js'), '/.methanol_virtual_module/inject.js', 'script', 'methanol-client')
	const roots = [{ root: state.PAGES_DIR, prefix: '' }]
	for (const entry of state.SOURCES) {
		if (typeof entry.find !== 'string') continue
		roots.push({ root: entry.replacement, prefix: entry.find })
	}
	for (const { root, prefix } of roots) {
		if (!root || !existsSync(root)) continue
		const files = await fg(DEV_ENTRY_PATTERN, {
			cwd: root,
			absolute: true,
			onlyFiles: true,
			ignore: DEV_ENTRY_IGNORE
		})
		for (const path of files.sort()) {
			const relPath = relative(root, path).replace(/\\/g, '/')
			const publicPath = `${prefix || ''}/${relPath}`.replace(/\/+/g, '/')
			add(path, publicPath.startsWith('/') ? publicPath : `/${publicPath}`)
		}
	}

	const sourceEntries = Object.fromEntries(records.map((record) => [
		record.entryName,
		{ import: record.fsPath, html: false }
	]))
	return { records, sourceEntries }
}

export const runRsbuildDev = async () => {
	const userConfig = await resolveUserRsbuildConfig('dev')
	let handleHtmlRequest = null
	const initialEntries = await collectDevEntries()
	let currentEntries = initialEntries
	let devManifestCache = null
	const { themeComponents, components, sources: componentSources } = await registerSiteComponents()
	let pagesContext = null
	let pagesContextToken = 0
	const setPagesContext = (next) => {
		pagesContext = next
		state.PAGES_CONTEXT = next
		pagesContextToken += 1
	}
	setPagesContext(await buildPagesContext())
	const htmlCache = new Map()
	let htmlCacheEpoch = 0
	const devBasePrefix = resolveBasePrefix()
	await preparePublicAssets()
	const { rsbuild, virtualModules } = await createSiteBundler(initialEntries.sourceEntries, userConfig, {
		get pageScripts() {
			if (state.NAVIGATION === 'static') return []
			return currentEntries.records
				.filter(record => record.kind === 'script' && containsPath(state.PAGES_DIR, record.fsPath))
				.map(record => withBase(record.publicPath))
		},
		setup({ server }) {
			server.middlewares.use((req, res, next) =>
				handleHtmlRequest ? handleHtmlRequest(req, res, next) : next()
			)
		},
		async refreshEntries() {
			currentEntries = await collectDevEntries()
			return currentEntries.sourceEntries
		}
	})
	const server = await rsbuild.createDevServer()

	// Rendering and edits both touch the active page metadata. Serialize these
	// operations while the initial worker snapshot compiles independently.
	let queue = Promise.resolve()
	const enqueueRender = task => {
		const result = queue.then(task)
		queue = result.catch(() => {})
		return result
	}
	const enqueue = task => enqueueRender(task).catch(error => console.error(error))

	const reload = () => {
		server.sockWrite('static-changed')
	}

	if (state.MERGED_ASSETS_DIR && state.USER_ASSETS_DIR) {
		const assetWatcher = chokidar.watch(state.USER_ASSETS_DIR, {
			ignoreInitial: true
		})
		const handleAssetUpdate = (type, path) => {
			const relPath = relative(state.USER_ASSETS_DIR, path)
			enqueue(async () => {
				await updateAsset({
					type,
					path,
					relPath,
					themeDir: state.THEME_ASSETS_DIR,
					userDir: state.USER_ASSETS_DIR,
					targetDir: state.MERGED_ASSETS_DIR
				})
				reload()
			})
		}
		assetWatcher.on('all', handleAssetUpdate)
	}

	const invalidateHtmlCache = () => {
		htmlCacheEpoch += 1
		htmlCache.clear()
	}

	const logMdxError = (phase, error, page = null) => {
		const target = page?.path || page?.routePath || 'unknown file'
		console.error(style.red(`\n[methanol] ${phase} error in ${target}`))
		console.error(error?.stack || error)
	}
	const formatDevError = (error) => {
		if (!error) return 'Unknown error'
		if (typeof error === 'string') return error
		if (error?.stack) return error.stack
		if (error?.message) return error.message
		return String(error)
	}
	const sendDevError = async (res, error) => {
		const message = formatDevError(error)
		const basePrefix = devBasePrefix || ''
		const html = HTMLRenderer.serialize(
			DevErrorPage({ message, basePrefix })(HTMLRenderer)
		)
		res.statusCode = 500
		res.setHeader('Content-Type', 'text/html')
		res.end(html)
	}

	const invalidatePagesIndex = () => {
		virtualModules.updatePages()
		virtualModules.updateRegistry()
	}

	const transformDevHtml = async (html, routePath) => {
		const scanned = await scanRenderedHtml(html, routePath, { rewriteInline: false })
		const stats = await server.environments.web.getStats()
		const statsHash = stats?.hash || stats?.stats?.map((item) => item.hash).filter(Boolean).join(':') || null
		if (!statsHash || devManifestCache?.hash !== statsHash) {
			const manifest = createAssetManifest({
				entryRecords: currentEntries.records,
				stats
			})
			devManifestCache = {
				hash: statsHash,
				resources: createRewriteResources(manifest, { entryModules: currentEntries.records })
			}
		}
		return rewriteHtmlContent(scanned.html, scanned.plan, routePath, devManifestCache.resources)
	}

	const prebuildHtmlCache = async (token) => {
		if (!pagesContext || token !== pagesContextToken) return
		const pages = pagesContext.pagesAll || pagesContext.pages || []
		if (!pages.length) return
		// In-place edits invalidate the worker snapshot without replacing pagesContext.
		const compileEpoch = htmlCacheEpoch
		const pool = createBuildWorkers(pagesContext, 'dev')
		try {
			const updates = await pool.compile()
			if (token !== pagesContextToken || compileEpoch !== htmlCacheEpoch) return
			pagesContext.applyUpdates(updates)
			invalidatePagesIndex()
			invalidateHtmlCache()
			const renderEpoch = htmlCacheEpoch
			const rendered = []
			await pool.render(updates, { onResult: result => rendered.push(result) })
			if (token !== pagesContextToken || renderEpoch !== htmlCacheEpoch) return
			for (const item of rendered) {
				const page = pages[item.id]
				if (!page) continue
				htmlCache.set(page.routePath, {
					html: item.html,
					path: page.path,
					epoch: renderEpoch,
					token
				})
			}
		} finally {
			await pool.close()
		}
	}

	const runInitialCompile = async () => {
		const token = pagesContextToken
		try {
			invalidateHtmlCache()
			await prebuildHtmlCache(token)
			if (token !== pagesContextToken) {
				return
			}
			reload()
		} catch (err) {
			console.error(err)
		}
	}

	const htmlMiddleware = async (req, res, next) => {
		if (!req.url || req.method !== 'GET') {
			return next()
		}

		const pathname = requestPath(req.url, devBasePrefix)
		if (!pathname) return next()
		if (pathname.startsWith('/rsbuild-hmr') || pathname.startsWith('/__rsbuild')) {
			return next()
		}

		const accept = req.headers.accept || ''
		if (!pathname.endsWith('.html') && !accept.includes('text/html')) {
			return next()
		}

		const context = pagesContext
		const route = routesForRequest(pathname).find(candidate =>
			context.pagesByRoute.has(candidate) || context.htmlByRoute.has(candidate)
		)
		if (!route && pathname.includes('.') && !pathname.endsWith('.html')) {
			for (const root of [state.PAGES_DIR, state.STATIC_DIR]) {
				if (!root) continue
				const candidate = resolve(root, pathname.slice(1))
				if (containsPath(root, candidate) && existsSync(candidate)) return next()
			}
		}

		const routePath = route || '/404'
		const rawPath = context.htmlByRoute.get(routePath)
		const pageMeta = context.pagesByRoute.get(routePath)
		if (!rawPath && !pageMeta) return next()
		const token = pagesContextToken
		const epoch = htmlCacheEpoch
		try {
			let html
			if (rawPath) {
				html = await readFile(rawPath, 'utf8')
			} else {
				const cached = htmlCache.get(routePath)
				const { path } = pageMeta
				if (cached?.path === path && cached.epoch === epoch && cached.token === token) {
					html = cached.html
				} else {
					html = await enqueueRender(async () => {
						const artifact = await compilePageMdx(pageMeta, context)
						return renderHtml(artifact, { ...themeComponents, ...components })
					})
					if (epoch === htmlCacheEpoch && token === pagesContextToken) {
						htmlCache.set(routePath, { html, path, epoch, token })
					}
				}
			}
			const output = await transformDevHtml(html, routePath)
			res.statusCode = route ? 200 : 404
			res.setHeader('Content-Type', 'text/html')
			res.end(output)
		} catch (err) {
			logMdxError('Page render', err, pageMeta || { path: rawPath, routePath })
			await sendDevError(res, err)
		}
	}

	handleHtmlRequest = htmlMiddleware

	await server.listen()

	runInitialCompile()

	const refreshPages = async (compilePath = null) => {
		setPagesContext(await buildPagesContext())
		if (compilePath) {
			const page = pagesContext.pagesAll.find(entry => entry.path === compilePath)
			if (page) await compileUpdatedPage(page)
		}
		invalidatePagesIndex()
		invalidateHtmlCache()
		reload()
	}

	const compileUpdatedPage = async (page) => {
		try {
			await compilePageMdx(page, pagesContext)
		} catch (err) {
			logMdxError('MDX compile', err, page)
		}
	}

	const getExportName = (path) => basename(path).split('.')[0]

	const findComponentExt = (dir, exportName) => {
		for (const ext of COMPONENT_EXTENSIONS) {
			if (
				existsSync(join(dir, `${exportName}${ext}`)) ||
				existsSync(join(dir, `${exportName}.client${ext}`)) ||
				existsSync(join(dir, `${exportName}.static${ext}`))
			) {
				return ext
			}
		}
		return null
	}

	const updateComponentEntry = async (path, { fallback = false } = {}) => {
		bumpComponentImportNonce()
		const exportName = getExportName(path)
		const dir = dirname(path)
		let ext = extname(path)
		let { component, hasClient, staticPath } = await buildComponentEntry({
			dir,
			exportName,
			ext
		})
		if (!component && fallback) {
			ext = findComponentExt(dir, exportName)
			if (ext) {
				;({ component, hasClient, staticPath } = await buildComponentEntry({
					dir,
					exportName,
					ext
				}))
			}
		}
		if (!component) {
			delete components[exportName]
			componentSources.delete(exportName)
			invalidateRegistryEntry(exportName)
			return { hasClient: false }
		}
		if (!hasClient) {
			invalidateRegistryEntry(exportName)
		}
		components[exportName] = component
		if (staticPath) {
			componentSources.set(exportName, staticPath)
		}
		return { hasClient }
	}

	const pageWatchPaths = [state.PAGES_DIR, state.THEME_PAGES_DIR].filter(Boolean)
	const pageWatcher = chokidar.watch(pageWatchPaths, {
		ignored: path => !pageWatchPaths.includes(path) && (
			isIgnoredEntry(basename(path)) || path === state.DIST_DIR || path === state.INTERMEDIATE_DIR
		),
		ignoreInitial: true
	})

	const PAGE_UPDATE_DEBOUNCE_MS = 30
	const pageUpdateTimers = new Map()

	const schedulePageUpdate = (path, kind) => {
		clearTimeout(pageUpdateTimers.get(path))
		pageUpdateTimers.set(path, setTimeout(() => {
			pageUpdateTimers.delete(path)
			enqueue(() => handlePageUpdate(path, kind))
		}, PAGE_UPDATE_DEBOUNCE_MS))
	}

	const resolveWatchedSource = (path) => {
		const inUserPages = routePathFromFile(path, state.PAGES_DIR)
		if (inUserPages) {
			return { pagesDir: state.PAGES_DIR, source: 'user', routePath: inUserPages }
		}
		if (state.THEME_PAGES_DIR) {
			const inThemePages = routePathFromFile(path, state.THEME_PAGES_DIR)
			if (inThemePages) {
				return { pagesDir: state.THEME_PAGES_DIR, source: 'theme', routePath: inThemePages }
			}
		}
		return null
	}

	const isUserHeadAsset = (path) => {
		const name = basename(path)
		if (name !== 'style.css' && name !== 'index.js' && name !== 'index.ts') {
			return false
		}
		const root = resolve(state.PAGES_DIR || '')
		return root && resolve(dirname(path)) === root
	}

	const handlePageUpdate = async (path, kind) => {
		if (isUserHeadAsset(path)) {
			invalidateHtmlCache()
			reload()
			return
		}
		const resolved = resolveWatchedSource(path)
		if (!resolved) return
		if (kind === 'unlink' || path.endsWith('.html')) {
			await refreshPages()
			return
		}
		const previous = pagesContext.pagesByRoute.get(resolved.routePath)
		if (previous?.path !== path) return refreshPages(path)
		const next = await buildPageEntry({ path, ...resolved, refresh: true })
		if (previous.hidden !== next.hidden || previous.isRoot !== next.isRoot || next.exclude) {
			return refreshPages(path)
		}
		// Invalidate before compilation and again once the new metadata is ready.
		invalidateHtmlCache()
		Object.assign(previous, next)
		pagesContext.refreshPagesTree()
		pagesContext.refreshLanguages()
		await compileUpdatedPage(previous)
		invalidatePagesIndex()
		invalidateHtmlCache()
		reload()
	}

	pageWatcher.on('all', (kind, path) => {
		if (kind === 'addDir' || kind === 'unlinkDir') enqueue(refreshPages)
		else schedulePageUpdate(path, kind)
	})

	const componentWatcher = chokidar.watch(state.COMPONENTS_DIR, {
		ignoreInitial: true
	})

	componentWatcher.on('all', (kind, path) => {
		if (kind === 'addDir' || kind === 'unlinkDir' || !isComponentFile(path)) return
		const client = isClientComponent(path)
		const removed = kind === 'unlink'
		if (removed && !client) {
			const current = componentSources.get(getExportName(path))
			if (current && current !== path && existsSync(current)) return
		}
		enqueue(async () => {
			const { hasClient } = await updateComponentEntry(path, { fallback: removed })
			invalidateHtmlCache()
			// Existing client modules are updated by Rspack's hot reload.
			if (client && kind === 'change') return
			if (hasClient || (removed && client)) virtualModules.updateRegistry()
			reload()
		})
	})
}
