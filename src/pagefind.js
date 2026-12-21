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

import { access, readFile } from 'fs/promises'
import { constants } from 'fs'
import { join, delimiter, dirname, resolve } from 'path'
import { spawn } from 'child_process'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { rspack } from '@rsbuild/core'
import picomatch from 'picomatch'
import { createArticleCache } from './client/article-cache.js'
import { expandArticle } from './client/article.js'
import { mapConcurrent } from './files.js'
import { htmlFileForRoute } from './routes.js'
import { state, cli } from './state.js'
import { createStageLogger } from './stage-logger.js'
import { logger } from './logger.js'

// Pagefind exposes its Node API under the ESM import condition only. Use
// the site's package for both the CLI and the in-memory indexer.
const resolvePagefind = () => {
	const resolver = new rspack.experiments.resolver.ResolverFactory({ conditionNames: ['node', 'import'] })
	for (const root of new Set([dirname(state.PAGES_DIR), state.ROOT_DIR, state.PROJECT_ROOT])) {
		const { path } = resolver.sync(root, 'pagefind')
		if (path) return path
	}
}

const resolvePagefindBin = async (entry) => {
	if (entry) {
		const runner = join(dirname(entry), 'runner', 'bin.cjs')
		try {
			await access(runner, constants.R_OK)
			return { command: process.execPath, args: [runner] }
		} catch {}
	}

	const binName = process.platform === 'win32' ? 'pagefind.cmd' : 'pagefind'
	const candidates = [
		join(state.PROJECT_ROOT, 'node_modules', '.bin', binName),
		join(state.ROOT_DIR, 'node_modules', '.bin', binName)
	]
	for (const candidate of candidates) {
		try {
			await access(candidate, constants.X_OK)
			return { command: candidate, args: [] }
		} catch {}
	}
	const pathEntries = (process.env.PATH || '').split(delimiter).filter(Boolean)
	for (const entry of pathEntries) {
		const candidate = join(entry, binName)
		try {
			await access(candidate, constants.X_OK)
			return { command: candidate, args: [] }
		} catch {}
	}
	return null
}

const toKebabCase = (value) =>
	String(value)
		.replace(/([a-z0-9])([A-Z])/g, '$1-$2')
		.replace(/_/g, '-')
		.toLowerCase()

const buildArgsFromOptions = (options) => {
	if (!options) return []
	if (Array.isArray(options)) {
		return options.map(String)
	}
	if (typeof options !== 'object') return []
	const args = []
	for (const [rawKey, rawValue] of Object.entries(options)) {
		if (!rawKey) continue
		const key = String(rawKey)
		const normalized = toKebabCase(key.replace(/^--/, ''))
		if (normalized === 'site' || normalized === 'site-dir' || normalized === 'source') {
			continue
		}
		const flag = key.startsWith('--') ? key : `--${normalized}`
		if (rawValue === true) {
			args.push(flag)
		} else if (rawValue === false || rawValue == null) {
			continue
		} else {
			args.push(flag, String(rawValue))
		}
	}
	return args
}

const runCommand = (command, args, options) =>
	new Promise((resolve) => {
		const child = spawn(command, args, {
			stdio: 'inherit',
			...options
		})
		child.on('close', (code) => resolve(code === 0))
		child.on('error', () => resolve(false))
	})

const indexArticles = async (entry, { pagesAll, htmlByRoute }) => {
	const pagefind = await import(pathToFileURL(entry).href)
	const { outputPath, outputSubdir = 'pagefind', glob, ...options } = state.PAGEFIND_BUILD || {}
	const matches = glob && picomatch(glob)
	const layouts = createArticleCache(file => readFile(join(state.DIST_DIR, file), 'utf8'))
	const routes = [...pagesAll.map(page => page.routePath), ...htmlByRoute.keys()]
	const { index, errors } = await pagefind.createIndex(options)
	if (errors.length) throw new Error(errors.join('\n'))
	try {
		// Let Pagefind parse the same markup as the browser, including language,
		// section metadata and body selectors. Keep only a few articles in flight.
		await mapConcurrent(routes, 4, async route => {
			const filename = htmlFileForRoute(route)
			if (matches && !matches(filename)) return
			const file = join(state.DIST_DIR, filename)
			const standalone = htmlByRoute.has(route)
			const content = standalone
				? await readFile(file, 'utf8')
				: await expandArticle(JSON.parse(gunzipSync(await readFile(file + '.bin'))), '', layouts)
			// Pagefind adds the site's base path when resolving results in the browser.
			const url = standalone || (options.keepIndexUrl && route.endsWith('/')) ? '/' + filename : route
			const { errors } = await index.addHTMLFile({ url, content })
			if (errors.length) throw new Error(`Pagefind (${route}): ${errors.join('\n')}`)
		})
		const result = await index.writeFiles({
			outputPath: outputPath ? resolve(state.PROJECT_ROOT, outputPath) : join(state.DIST_DIR, outputSubdir)
		})
		if (result.errors.length) throw new Error(result.errors.join('\n'))
	} finally {
		await index.deleteIndex()
	}
}

export const runPagefind = async (pagesContext) => {
	const entry = resolvePagefind()
	const app = state.NAVIGATION === 'app'
	if (app && !entry) throw new Error('App search requires the pagefind Node package in the site project.')
	const bin = app ? null : await resolvePagefindBin(entry)
	if (!app && !bin) {
		logger.warn('Pagefind not found; skipping search indexing.')
		return false
	}
	const logEnabled = state.CURRENT_MODE === 'production' && !cli.CLI_VERBOSE
	const stageLogger = createStageLogger(logEnabled)
	const token = stageLogger.start('Indexing search')

	if (cli.CLI_VERBOSE) {
		logger.info('Running Pagefind search indexing...')
	}

	if (app) {
		await indexArticles(entry, pagesContext)
		stageLogger.end(token)
		return true
	}
	const extraArgs = buildArgsFromOptions(state.PAGEFIND_BUILD)
	const ok = await runCommand(bin.command, [...bin.args, '--site', state.DIST_DIR, ...extraArgs], {
		cwd: state.PROJECT_ROOT,
		stdio: cli.CLI_VERBOSE ? 'inherit' : 'ignore'
	})
	if (!ok) {
		logger.warn('Pagefind failed to build search index.')
	}
	stageLogger.end(token)
	return ok
}
