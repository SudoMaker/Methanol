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
import { readFile, stat } from 'fs/promises'
import { resolve } from 'node:path'
import { containsPath } from './files.js'
import { requestPath, routesForRequest, htmlFileForRoute } from './routes.js'
import { createRsbuild, mergeRsbuildConfig } from '@rsbuild/core'
import { state, cli } from './state.js'
import { resolveBasePrefix, resolveUserRsbuildConfig } from './config.js'

const createRoutingMiddleware = (distDir) => {
	const basePrefix = resolveBasePrefix()

	return async (req, res, next) => {
		if (!req.url || (req.method !== 'GET' && req.method !== 'HEAD')) return next()
		const accept = req.headers.accept || ''
		const pathname = requestPath(req.url, basePrefix)
		if (!pathname) return next()
		const wantsHtml = pathname.endsWith('.html') || accept.includes('text/html')
		if (!wantsHtml && !accept.includes('*/*')) return next()
		const exact = resolve(distDir, pathname.slice(1))
		if (!containsPath(distDir, exact)) return next()
		const file = await stat(exact).catch(() => null)
		if (file?.isFile()) return next()

		// Preview can run without the site's config and across rebuilds.
		for (const route of routesForRequest(pathname)) {
			const candidate = resolve(distDir, htmlFileForRoute(route))
			if (!containsPath(distDir, candidate)) return next()
			if (existsSync(candidate)) return next()
			if (existsSync(candidate + '.bin')) {
				// Let Rsbuild serve the shell with its usual ETag and compression.
				req.url = basePrefix + '/index.html'
				return next()
			}
		}
		if (!wantsHtml) return next()
		const notFound = resolve(distDir, '404.html')
		const app = !existsSync(notFound) && existsSync(notFound + '.bin')
		if (!app && pathname.includes('.') && !pathname.endsWith('.html')) return next()
		const fallback = app ? resolve(distDir, 'index.html') : notFound
		if (!existsSync(fallback)) return next()
		res.statusCode = 404
		res.setHeader('Content-Type', 'text/html; charset=utf-8')
		res.end(await readFile(fallback))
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
				server.middlewares.use(createRoutingMiddleware(distDir))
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
