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

import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { state, cli } from './state.js'
import { resolveUserRsbuildConfig } from './config.js'
import { buildPagesContext } from './pages.js'
import { registerSiteComponents } from './components.js'
import { createBuildWorkers } from './workers/build-pool.js'
import { createStageLogger } from './stage-logger.js'
import { preparePublicAssets } from './public-assets.js'
import { stageHtml, scanHtmlEntries, writeHtmlEntry } from './html/build-html.js'
import { writeAppShell } from './html/app.js'
import { createRewriteResources } from './html/worker-html.js'
import { runRsbuildBuild } from './bundle.js'
import { runPagefind } from './pagefind.js'
import { generateRssFeed, selectFeedPages } from './feed.js'
import { buildPrecacheManifest, patchServiceWorker, writeWebManifest } from './pwa.js'
import { hostingRules, writeHostingRules } from './hosting.js'

export const buildSite = async (runHooks, project) => {
	const logger = createStageLogger(!cli.CLI_VERBOSE)
	const userConfig = await resolveUserRsbuildConfig('build')
	await registerSiteComponents()
	await preparePublicAssets()
	const pagesContext = await buildPagesContext()
	state.PAGES_CONTEXT = pagesContext
	const rules = state.HOSTING && hostingRules(pagesContext.site, project)
	const agentDocs = state.LLMS_ENABLED && await import('./agent-docs.js')
	if (agentDocs) agentDocs.selectMarkdownPages(pagesContext)
	const { pagesAll: pages, htmlByRoute } = pagesContext
	const app = state.NAVIGATION === 'app'
	if (app && htmlByRoute.has('/')) throw new Error('App mode reserves index.html for the shell. Use an MDX or Markdown homepage.')
	const htmlStageDir = state.INTERMEDIATE_DIR || resolve(state.PAGES_DIR, '.methanol/html')
	await rm(htmlStageDir, { recursive: true, force: true })
	await rm(resolve(state.PAGES_DIR, '.methanol/inline'), { recursive: true, force: true })

	const stage = async (label, task) => {
		const token = logger.start(label)
		let completed = 0
		const progress = () => logger.update(token, `${label} [${++completed}/${pages.length}]`)
		const value = await task(progress)
		logger.end(token)
		return value
	}

	const rssContent = new Map()
	const pool = createBuildWorkers(pagesContext)
	try {
		const updates = await stage('Compiling MDX', pool.compile)
		pagesContext.applyUpdates(updates)

		const feedPages = state.RSS_ENABLED ? selectFeedPages(pagesContext.pages, state.RSS_OPTIONS || {}) : []
		const scans = []
		await stage(app ? 'Rendering article regions' : 'Rendering pages', onProgress => pool.render(updates, {
			htmlStageDir,
			feedPaths: new Set(feedPages.map(page => page.path)),
			onProgress,
			onResult({ id, scan, feedContent }) {
				const page = pages[id]
				scans.push({ routePath: page.routePath, scan })
				if (feedContent != null) rssContent.set(page.path, feedContent)
			}
		}))
		const staticEntries = []
		for (const [routePath, path] of htmlByRoute) {
			const entry = await stageHtml(await readFile(path, 'utf8'), routePath, htmlStageDir)
			staticEntries.push(entry)
			scans.push(entry)
		}

		const inputs = await scanHtmlEntries(scans)
		await runHooks('preBundle', pagesContext)
		const shouldBundle = state.PWA_ENABLED || inputs.entryModules.length || inputs.assetsEntryPath
		const manifest = shouldBundle ? await stage('Building bundle', () => runRsbuildBuild(inputs, userConfig)) : {}
		await runHooks('postBundle', pagesContext)
		await runHooks('preWrite', pagesContext)
		if (!shouldBundle) {
			await rm(state.DIST_DIR, { recursive: true, force: true })
			await mkdir(state.DIST_DIR, { recursive: true })
			if (state.STATIC_DIR) {
				await cp(state.STATIC_DIR, state.DIST_DIR, { recursive: true, dereference: true })
			}
		}

		const resources = createRewriteResources(manifest, inputs)
		const fragments = await stage(app ? 'Writing articles' : 'Rewriting HTML', onProgress => pool.rewrite(resources, onProgress))
		const shared = new Map()
		for (const result of fragments) {
			for (const [name, html] of result) shared.set(name, html)
		}
		if (shared.size) {
			await mkdir(resolve(state.DIST_DIR, 'assets/navigation'), { recursive: true })
			for (const [name, html] of shared) await writeFile(resolve(state.DIST_DIR, name), html)
		}
		if (app) await writeAppShell(pagesContext, inputs, resources)
		for (const entry of staticEntries) await writeHtmlEntry(entry, resources)
		await runHooks('postWrite', pagesContext)
	} finally {
		await pool.close()
	}

	await stage('Finalizing build', () => runHooks('finalize', pagesContext))
	if (agentDocs) await agentDocs.writeIndexes(pagesContext)
	if (state.PAGEFIND_ENABLED) await runPagefind(pagesContext)
	if (state.RSS_ENABLED) await generateRssFeed(pagesContext, rssContent)
	if (state.PWA_ENABLED) {
		const options = { distDir: state.DIST_DIR, options: state.PWA_OPTIONS }
		await writeWebManifest(options)
		const precache = await buildPrecacheManifest(options)
		if (precache?.manifestHash) {
			await patchServiceWorker({ distDir: state.DIST_DIR, manifestHash: precache.manifestHash })
		}
	}
	if (state.HOSTING) await writeHostingRules(pagesContext.site, state.USER_ASSETS_DIR, rules)
	await runHooks('postBuild', pagesContext)
	return { totalPages: pages.length + htmlByRoute.size, deployDir: rules?.deployDir }
}
