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

import { parentPort, workerData } from 'node:worker_threads'
import { loadUserConfig, applyConfig, resolveUserRsbuildConfig } from '../config.js'
import { state, cli } from '../state.js'
import { registerSiteComponents } from '../components.js'
import { createPagesContextFromPages } from '../page-context.js'
import { compilePageMdx, renderHtml, renderPageContent } from '../mdx.js'
import { stageHtml, writeHtmlEntry } from '../html/build-html.js'
import { prepareArticle } from '../html/app.js'
import { mapConcurrent } from '../files.js'

const { mode, command, ids, writeConcurrency } = workerData
await applyConfig(await loadUserConfig(mode, cli.CLI_CONFIG_PATH), mode)
await resolveUserRsbuildConfig(command)
const registry = await registerSiteComponents()
const components = { ...registry.themeComponents, ...registry.components }
const agentDocs = state.LLMS_ENABLED && await import('../agent-docs.js')
const compiled = new Map()
const staged = []
let pagesContext

const compile = async () => {
	const updates = []
	for (const id of ids) {
		const page = pagesContext.pagesAll[id]
		try {
			compiled.set(id, await compilePageMdx(page, pagesContext, { refreshPagesTree: false }))
		} catch (error) {
			throw new Error(`Failed to compile ${page.path}`, { cause: error })
		}
		updates.push({ id, title: page.title, toc: page.toc })
		parentPort.postMessage({ stage: 'compile', type: 'progress' })
	}
	return updates
}

const render = async ({ htmlStageDir, feedPaths }) => {
	// Rendering shares rEFui hydration state within a worker. Keep it sequential.
	for (const id of ids) {
		const pageMeta = pagesContext.pagesAll[id]
		try {
			const artifact = compiled.get(id)
			const capture = pageMeta.markdown && agentDocs.createMarkdownCapture()
			const html = await renderHtml(artifact, components, capture)
			if (htmlStageDir) {
				const rendered = capture?.finish()
				const feedContent = feedPaths.has(pageMeta.path) ? await renderPageContent(artifact, components) : null
				const entry = state.NAVIGATION === 'app'
					? await prepareArticle(html, pageMeta.routePath)
					: await stageHtml(html, pageMeta.routePath, htmlStageDir)
				entry.rendered = rendered
				staged.push(entry)
				parentPort.postMessage({ stage: 'render', type: 'result', id, scan: entry.scan, feedContent })
			} else {
				parentPort.postMessage({ stage: 'render', type: 'result', id, html })
			}
			compiled.delete(id)
			parentPort.postMessage({ stage: 'render', type: 'progress' })
		} catch (error) {
			throw new Error(`Failed to render ${pageMeta.path}`, { cause: error })
		}
	}
}

// The coordinator waits for every worker before starting the next stage.
// Uncaught errors propagate through the worker's error event.
parentPort.on('message', async message => {
	const { stage } = message
	let updates
	switch (stage) {
		case 'setPages':
			pagesContext = createPagesContextFromPages(message)
			state.PAGES_CONTEXT = pagesContext
			break
		case 'compile':
			updates = await compile()
			break
		case 'sync':
			pagesContext.applyUpdates(message.updates)
			break
		case 'render':
			await render(message)
			break
		case 'rewrite': {
			await mapConcurrent(staged, writeConcurrency, async entry => {
				await writeHtmlEntry(entry, message.resources, pagesContext.fragments)
				if (agentDocs) {
					const page = pagesContext.pagesByRoute.get(entry.routePath)
					if (page.markdown) await agentDocs.writeMarkdown(page, pagesContext, entry.rendered)
				}
				parentPort.postMessage({ stage, type: 'progress' })
			})
			updates = pagesContext.fragments
			break
		}
		default:
			throw new Error(`Unknown build stage ${stage}`)
	}
	parentPort.postMessage({ stage, type: 'done', updates })
})
