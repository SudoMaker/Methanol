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
import { resolve } from 'node:path'
import { containsPath } from './files.js'
import { requestPath, routesForRequest, htmlFileForRoute } from './routes.js'
import { createRsbuild, mergeRsbuildConfig } from '@rsbuild/core'
import { state, cli } from './state.js'
import { resolveBasePrefix, resolveUserRsbuildConfig } from './config.js'

const createRoutingMiddleware = (distDir, notFoundPath) => {
	let cachedHtml = null
	const loadNotFoundHtml = async () => {
		if (!existsSync(notFoundPath)) return null
		if (cachedHtml != null) return cachedHtml
		cachedHtml = await readFile(notFoundPath, 'utf-8')
		return cachedHtml
	}
	const basePrefix = resolveBasePrefix()

	return async (req, res, next) => {
		if (!req.url || req.method !== 'GET') return next()
		const accept = req.headers.accept || ''
		const pathname = requestPath(req.url, basePrefix)
		if (!pathname) return next()
		if (pathname.includes('.') && !pathname.endsWith('.html')) return next()
		if (!pathname.endsWith('.html') && !accept.includes('text/html')) return next()

		for (const route of routesForRequest(pathname)) {
			const candidate = resolve(distDir, htmlFileForRoute(route))
			if (containsPath(distDir, candidate) && existsSync(candidate)) return next()
		}
		const html = await loadNotFoundHtml()
		if (!html) return next()
		res.statusCode = 404
		res.setHeader('Content-Type', 'text/html')
		res.end(html)
	}
}

export const runRsbuildPreview = async () => {
	const userConfig = await resolveUserRsbuildConfig('preview')
	const distDir = resolve(state.DIST_DIR)
	if (!existsSync(distDir)) {
		console.error(`Dist directory not found: ${distDir}`)
		console.error('Run a production build before previewing.')
		process.exit(1)
	}
	const notFoundPath = resolve(distDir, '404.html')
	const printUrls = ({ urls }) => urls.map((url) => new URL(state.BUILD_BASE || '/', url).href)
	const baseConfig = {
		root: state.PAGES_DIR,
		logLevel: 'info',
		output: { distPath: { root: distDir } },
		server: {
			base: state.BUILD_BASE || '/',
			htmlFallback: false,
			publicDir: false,
			printUrls,
			setup: ({ server }) => {
				server.middlewares.use(createRoutingMiddleware(distDir, notFoundPath))
			}
		}
	}
	const finalConfig = userConfig ? mergeRsbuildConfig(baseConfig, userConfig) : baseConfig
	finalConfig.output = {
		...(finalConfig.output || {}),
		distPath: {
			...((typeof finalConfig.output?.distPath === 'object' && finalConfig.output.distPath) || {}),
			root: distDir
		}
	}
	finalConfig.server = {
		...(finalConfig.server || {}),
		base: state.BUILD_BASE || '/',
		htmlFallback: false,
		publicDir: false,
		printUrls
	}
	if (cli.CLI_PORT != null) finalConfig.server.port = cli.CLI_PORT
	if (cli.CLI_HOST !== null) finalConfig.server.host = cli.CLI_HOST
	const rsbuild = await createRsbuild({
		cwd: state.PAGES_DIR,
		callerName: 'methanol',
		config: finalConfig
	})
	await rsbuild.preview()
}
