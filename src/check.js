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

import { posix, relative } from 'node:path'
import { visit } from 'unist-util-visit'
import { applyConfig, loadUserConfig, resolveUserRsbuildConfig } from './config.js'
import { cli, state } from './state.js'
import { buildPagesContext } from './pages.js'
import { compileMdxSource } from './mdx-compiler.js'
import { documentLink } from './doc-links.js'
import { walkFiles } from './files.js'
import { normalizePath } from './path-utils.js'
import { articleFile } from './base.js'

const location = (page, position) => ({
	file: normalizePath(relative(state.PROJECT_ROOT, page.path)),
	line: (page.contentLineOffset || 0) + (position?.line || 1),
	column: position?.column || 1
})

async function checkDocuments(context, diagnostics) {
	const ids = new Map()
	const links = []
	const assets = new Set()
	for (const root of [state.THEME_ASSETS_DIR, state.USER_ASSETS_DIR]) {
		if (root) await walkFiles(root, {
			ignore: ({ name }) => name.startsWith('.'),
			onFile: ({ relativePath }) => assets.add('/' + relativePath)
		})
	}
	const pages = context.pagesAll.filter(page => page.source === 'user')
	for (const page of pages) {
		const anchors = new Set()
		const outgoing = []
		try {
			// Use the actual compiler and heading slugger, but never run the
			// page module, render a theme or populate the production cache.
			await compileMdxSource(page, tree => {
				visit(tree, ['element', 'mdxJsxFlowElement', 'mdxJsxTextElement'], node => {
					const name = node.tagName ?? node.name
					const attr = key => node.properties?.[key] ?? node.attributes?.find(a => a.name === key)?.value
					const id = attr('id') || (name === 'a' && attr('name'))
					if (typeof id === 'string') anchors.add(id)
					const href = name === 'a' && attr('href')
					if (typeof href === 'string') outgoing.push({ page, href, position: node.position?.start })
				})
			})
			ids.set(page.routePath, anchors)
			links.push(...outgoing)
		} catch (error) {
			diagnostics.push({ code: 'compile', ...location(page, error), message: error.reason || error.message })
		}
	}
	for (const { page, href, position } of links) {
		const report = (code, message) => diagnostics.push({ code, ...location(page, position), href, message })
		const link = documentLink(href, page, context)
		if (!link) continue
		if (link.invalid) {
			report('invalid-url', `Invalid URL encoding in ${href}`)
			continue
		}
		const { path, route, url, anchor, alternative } = link
		if (!route) {
			// File downloads and generated bundles are outside a source check.
			if (assets.has(path) || articleFile(path, file => assets.has(file))) continue
			if (alternative) {
				const suggestion = alternative.routeHref + url.search + url.hash
				diagnostics.push({
					code: 'trailing-slash', ...location(page, position), href, suggestion,
					message: `No directory index at ${path}. Use ${suggestion}`
				})
			} else if (['', '.html', '.md', '.mdx'].includes(posix.extname(path))) {
				report('missing-page', `No page matches ${href}`)
			}
			continue
		}
		const known = ids.get(route)
		if (known && anchor && anchor !== 'top' && !known.has(anchor)) {
			report('missing-anchor', `No anchor #${anchor} on ${route}`)
		}
	}
	return pages.length
}

export async function checkSite() {
	const diagnostics = []
	let pages = 0
	try {
		const config = await loadUserConfig('production', cli.CLI_CONFIG_PATH)
		await applyConfig(config, 'production')
		await resolveUserRsbuildConfig('build')
		pages = await checkDocuments(await buildPagesContext(), diagnostics)
	} catch (error) {
		if (error.code === 'frontmatter') {
			const { mark, reason, message } = error.cause
			const position = mark && { line: mark.line + 1, column: mark.column + 1 }
			diagnostics.push({ code: 'frontmatter', ...location(error, position), message: reason || message })
		} else {
			diagnostics.push({ code: 'project', message: error.message })
		}
	}
	const ok = diagnostics.length === 0
	if (cli.argv.json) {
		process.stdout.write(JSON.stringify({ ok, pages, diagnostics }) + '\n')
	} else {
		for (const { code, file, line, column, message } of diagnostics) {
			const prefix = file ? `${file}:${line}:${column} ` : ''
			console.error(`${prefix}[${code}] ${message}`)
		}
		console.log(`Checked ${pages} pages, found ${diagnostics.length} problems.`)
	}
	if (!ok) process.exitCode = 1
}
