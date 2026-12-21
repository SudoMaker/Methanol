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

import { rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createRsbuild, mergeRsbuildConfig } from '@rsbuild/core'
import { refui } from 'refui-compiler/rspack'
import { appRouteRules } from './routes.js'
import { state, cli } from './state.js'
import { MethanolResolverPlugin, MethanolRefurbishPlugin, createMethanolVirtualModules } from './rsbuild-plugins.js'
import { createAssetManifest, entryAssetsFromStats } from './asset-manifest.js'
import { normalizePath } from './path-utils.js'
import { hashMd5, walkFiles } from './files.js'

const makeInputKey = (prefix, value) => `${prefix}-${hashMd5(value).slice(0, 12)}`

export const createSiteBundler = async (sourceEntries, userConfig, dev = null, pageScripts) => {
	const virtualModules = createMethanolVirtualModules(() => dev ? dev.pageScripts : pageScripts)
	const app = !dev && state.NAVIGATION === 'app'
	const inPlace = !dev && state.NAVIGATION !== 'static'
	const publicFiles = []
	if (inPlace && state.STATIC_DIR) {
		await walkFiles(state.STATIC_DIR, {
			ignore: ({ name }) => name.startsWith('.'),
			onFile: ({ relativePath }) => publicFiles.push(relativePath)
		})
	}
	const publicDir = !state.STATIC_DIR
		? false
		: { name: state.STATIC_DIR, copyOnBuild: !dev, watch: false }
	const sourceDirs = [
		state.PAGES_DIR,
		state.COMPONENTS_DIR,
		state.THEME_COMPONENTS_DIR,
		resolve(import.meta.dirname, '../themes/shared'),
		resolve(import.meta.dirname, 'client')
	].filter(Boolean)
	const baseConfig = {
		root: state.PAGES_DIR,
		logLevel: dev || cli.CLI_VERBOSE ? 'info' : 'error',
		source: {
			define: {
				__METHANOL_NAVIGATION__: JSON.stringify(state.NAVIGATION !== 'static'),
				__METHANOL_APP__: JSON.stringify(app),
				__METHANOL_APP_RULES__: JSON.stringify(inPlace ? appRouteRules(state.PAGES_CONTEXT, publicFiles) : null)
			},
			entry: sourceEntries,
			include: sourceDirs
		},
		output: {
			distPath: {
				root: state.DIST_DIR,
				js: 'assets',
				css: 'assets',
				jsAsync: 'assets',
				cssAsync: 'assets'
			},
			assetPrefix: state.BUILD_BASE || '/',
			...(!dev && { minify: true, legalComments: 'none' })
		},
		...(dev && { dev: { hmr: true, liveReload: true } }),
		server: {
			...(dev && { setup: dev.setup }),
			base: state.BUILD_BASE || '/',
			publicDir
		},
		resolve: {
			dedupe: ['refui', 'methanol']
		},
		tools: {
			htmlPlugin: false,
			swc: (config) => {
				config.jsc ||= {}
				config.jsc.transform ||= {}
				config.jsc.transform.react = {
					...(config.jsc.transform.react || {}),
					runtime: 'automatic',
					importSource: 'refui',
					development: Boolean(dev),
					throwIfNamespace: false
				}
				return config
			},
			rspack: (config) => {
				config.plugins ||= []
				config.plugins.push(new MethanolResolverPlugin(), virtualModules.plugin)
				if (dev) {
					config.plugins.push(new MethanolRefurbishPlugin())
					const baseEntry = config.entry
					config.entry = async () => {
						const inherited = typeof baseEntry === 'function' ? await baseEntry() : baseEntry
						return { ...inherited, ...await dev.refreshEntries() }
					}
				} else {
					// The built-in themes live under node_modules in consuming projects.
					config.plugins.push(refui({
						mode: state.REFUI_COMPILER_MODE,
						exclude: {
							and: [/[\\/]node_modules[\\/]/, { not: sourceDirs }]
						}
					}))
				}
				config.optimization ||= {}
				config.optimization.runtimeChunk = dev ? 'single' : false
				return config
			}
		}
	}
	const finalConfig = userConfig ? mergeRsbuildConfig(baseConfig, userConfig) : baseConfig

	// Keep the pipeline deterministic: user config may extend the build but cannot relocate core outputs or entries.
	finalConfig.root = state.PAGES_DIR
	finalConfig.source = { ...(finalConfig.source || {}), entry: sourceEntries }
	finalConfig.output = {
		...(finalConfig.output || {}),
		distPath: {
			...((typeof finalConfig.output?.distPath === 'object' && finalConfig.output.distPath) || {}),
			root: state.DIST_DIR
		},
		cleanDistPath: !dev,
		...(dev && { filenameHash: false, assetPrefix: state.BUILD_BASE || '/' }),
		dataUriLimit: 0
	}
	finalConfig.server = { ...(finalConfig.server || {}), publicDir }
	if (dev) {
		finalConfig.dev = { ...finalConfig.dev, lazyCompilation: false }
		finalConfig.server.base = state.BUILD_BASE || '/'
		finalConfig.server.htmlFallback = false
		if (cli.CLI_PORT != null) finalConfig.server.port = cli.CLI_PORT
		if (cli.CLI_HOST != null) finalConfig.server.host = cli.CLI_HOST
	}
	finalConfig.tools = { ...(finalConfig.tools || {}), htmlPlugin: false }

	const rsbuild = await createRsbuild({
		cwd: state.PAGES_DIR,
		callerName: 'methanol',
		config: finalConfig
	})
	return { rsbuild, virtualModules }
}

export const runRsbuildBuild = async (inputs, userConfig) => {
	const { entryModules } = inputs
	const sourceEntries = {}
	const entryRecords = []
	let assetsEntryName = null
	for (const entry of entryModules.sort((a, b) => a.fsPath.localeCompare(b.fsPath))) {
		const normalized = normalizePath(entry.fsPath)
		const entryName = makeInputKey(entry.kind || 'chunk', normalized)
		sourceEntries[entryName] = { import: normalized, html: false }
		entryRecords.push({ ...entry, entryName })
	}
	if (inputs.assetsEntryPath) {
		const normalized = normalizePath(inputs.assetsEntryPath)
		const entryName = makeInputKey('assets', normalized)
		sourceEntries[entryName] = { import: normalized, html: false }
		assetsEntryName = entryName
	}
	if (cli.CLI_VERBOSE && Object.keys(sourceEntries).length === 0) {
		console.log('Rsbuild pipeline: no wrapper entries detected (no module scripts/stylesheets found)')
	}
	if (state.PWA_ENABLED) {
		sourceEntries.sw = {
			import: normalizePath(resolve(import.meta.dirname, 'client', 'sw.js')),
			html: false,
			filename: 'sw.js',
			runtime: false,
			chunkLoading: false,
			asyncChunks: false
		}
	}
	const { rsbuild } = await createSiteBundler(sourceEntries, userConfig, null, inputs.pageScripts)
	const result = await rsbuild.build()
	try {
		const manifest = createAssetManifest({ entryRecords, stats: result.stats })
		const protectedJavaScript = new Set()
		for (const record of entryRecords.filter((entry) => entry.kind !== 'style')) {
			for (const file of entryAssetsFromStats(result.stats, record.entryName)?.js || []) {
				protectedJavaScript.add(file)
			}
		}
		const serviceWorkerJavaScript = entryAssetsFromStats(result.stats, 'sw')?.js || []
		if (state.PWA_ENABLED && (serviceWorkerJavaScript.length !== 1 || serviceWorkerJavaScript[0] !== 'sw.js')) {
			throw new Error('Rsbuild must emit the service worker as a standalone sw.js file')
		}
		for (const file of serviceWorkerJavaScript) {
			protectedJavaScript.add(file)
		}
		const unusedEntryNames = [
			...entryRecords.filter((entry) => entry.kind === 'style').map((entry) => entry.entryName),
			assetsEntryName
		].filter(Boolean)
		for (const entryName of unusedEntryNames) {
			for (const file of entryAssetsFromStats(result.stats, entryName)?.js || []) {
				if (!protectedJavaScript.has(file)) {
					await rm(resolve(state.DIST_DIR, file), { force: true })
				}
			}
		}
		return manifest
	} finally {
		await result.close()
	}
}
