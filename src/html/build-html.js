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

import { writeFile, readFile, mkdir, rm, copyFile } from 'node:fs/promises'
import { resolve, dirname, relative } from 'node:path'
import { normalizePath } from '../path-utils.js'
import { state } from '../state.js'
import { hashMd5 } from '../files.js'
import { htmlFileForRoute } from '../routes.js'
import { scanRenderedHtml, rewriteHtmlContent } from './worker-html.js'

export const stageHtml = async (html, routePath, directory) => {
	const result = await scanRenderedHtml(html, routePath)
	const stagePath = resolve(directory, htmlFileForRoute(routePath))
	await mkdir(dirname(stagePath), { recursive: true })
	await writeFile(stagePath, result.html)
	return { stagePath, routePath, scan: result.scan, plan: result.plan }
}

export const writeHtmlEntry = async ({ stagePath, routePath, plan }, resources) => {
	const target = resolve(state.DIST_DIR, htmlFileForRoute(routePath))
	await mkdir(dirname(target), { recursive: true })
	if (!plan.scripts.length && !plan.styles.length && !plan.icons.length && !plan.media.length) {
		return copyFile(stagePath, target)
	}
	const html = await readFile(stagePath, 'utf8')
	await writeFile(target, rewriteHtmlContent(html, plan, routePath, resources))
}

export const scanHtmlEntries = async (entries) => {
	const methanolDir = resolve(state.PAGES_DIR, '.methanol')
	const entriesDir = resolve(methanolDir, 'entries')
	const assetsEntryPath = resolve(methanolDir, 'assets-entry.js')
	await rm(entriesDir, { recursive: true, force: true })
	await mkdir(entriesDir, { recursive: true })
	const assetUrls = new Set()
	const scripts = new Set()
	const stylePaths = new Set()
	const entryModules = []
	let commonScriptEntry = null
	let sharedPrefix

	// Worker completion order must not affect module IDs or import order.
	entries.sort((a, b) => htmlFileForRoute(a.routePath).localeCompare(htmlFileForRoute(b.routePath)))
	for (const { scan } of entries) {
		if (scan.scripts.length) {
			sharedPrefix ??= scan.scripts
			const mismatch = sharedPrefix.findIndex((script, i) => script !== scan.scripts[i])
			if (mismatch !== -1) sharedPrefix = sharedPrefix.slice(0, mismatch)
		}
		for (const script of scan.scripts) scripts.add(script)
		for (const style of scan.styles) stylePaths.add(style)
		for (const asset of scan.assets) assetUrls.add(asset)
	}

	const createEntryModule = async (kind, publicPath, content = `import ${JSON.stringify(publicPath)}`) => {
		const hash = hashMd5(`${kind}:${publicPath || content}`)
		const fsPath = resolve(entriesDir, `${kind}-${hash}.js`)
		const manifestKey = normalizePath(relative(state.PAGES_DIR, fsPath))
		await writeFile(fsPath, content)
		const entry = { kind, publicPath, fsPath, manifestKey }
		entryModules.push(entry)
		return entry
	}

	for (const style of stylePaths) await createEntryModule('style', style)
	const commonScripts = new Set(sharedPrefix)
	if (commonScripts.size) {
		const imports = sharedPrefix.map(script => `import ${JSON.stringify(script)}`).join('\n')
		commonScriptEntry = await createEntryModule('script-common', null, imports)
	}
	for (const script of scripts) {
		if (!commonScripts.has(script)) await createEntryModule('script', script)
	}

	if (assetUrls.size) {
		const imports = [...assetUrls].sort().map(url => `import ${JSON.stringify(url)};`)
		await writeFile(assetsEntryPath, imports.join('\n'))
	} else {
		await rm(assetsEntryPath, { force: true })
	}
	return {
		entryModules,
		commonScripts,
		commonScriptEntry,
		assetsEntryPath: assetUrls.size ? assetsEntryPath : null
	}
}
