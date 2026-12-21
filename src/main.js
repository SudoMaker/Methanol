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

import { loadUserConfig, applyConfig, createSite } from './config.js'
import { runRsbuildDev } from './dev-server.js'
import { buildSite } from './build-system.js'
import { deploymentCommand, runDeployment } from './deploy.js'
import { runRsbuildPreview } from './preview-server.js'
import { cli, state } from './state.js'
import { HTMLRenderer } from './renderer.js'
import { readFile } from 'fs/promises'
import { style, logger } from './logger.js'

const printBanner = async () => {
	try {
		const pkgUrl = new URL('../package.json', import.meta.url)
		const raw = await readFile(pkgUrl, 'utf-8')
		const pkg = JSON.parse(raw)
		const version = `v${pkg.version}`
		const isTty = Boolean(process.stdout && process.stdout.isTTY)
		const label = `Methanol ${version}`.trim()
		if (isTty) {
			const bannerUrl = new URL('../banner.txt', import.meta.url)
			const banner = await readFile(bannerUrl, 'utf-8')
			console.log(banner.trimEnd())
			console.log(`\n\t${label}\n`)
		} else {
			console.log(label)
		}
	} catch {
		console.log('Methanol')
	}
}

const main = async () => {
	await printBanner()
	const command = cli.command
	if (!command) {
		cli.showHelp()
		process.exit(1)
	}
	const normalizedCommand = command === 'preview' ? 'serve' : command
	const isDev = normalizedCommand === 'dev'
	const isPreview = normalizedCommand === 'serve'
	const isDeploy = normalizedCommand === 'deploy'
	const isBuild = normalizedCommand === 'build' || isDeploy
	const mode = isDev ? 'development' : 'production'
	const config = await loadUserConfig(mode, cli.CLI_CONFIG_PATH)
	await applyConfig(config, mode)
	// Switching providers must not reuse another provider's destination.
	const defaults = config.hosting && config.hosting !== state.HOSTING ? undefined : config.deploy
	const deployment = isDeploy ? deploymentCommand(state.HOSTING, state.DIST_DIR, defaults, cli.argv) : null
	const hookContext = {
		mode,
		root: state.ROOT_DIR,
		command: normalizedCommand,
		isDev,
		isBuild,
		isDeploy,
		isPreview,
		HTMLRenderer,
		site: createSite(),
		data: {}
	}
	const runHooks = async (name, pagesContext) => {
		const context = pagesContext ? {
			...hookContext,
			pagesContext,
			pages: pagesContext.pages,
			pagesTree: pagesContext.pagesTree,
			pagesByRoute: pagesContext.pagesByRoute,
			site: pagesContext.site
		} : hookContext
		for (const hook of state.hooks[name]) await hook(context)
	}
	if (isPreview) return runRsbuildPreview()
	const startTime = performance.now()
	if (isDev || isBuild) await runHooks('preBuild')
	if (isDev) return runRsbuildDev()
	if (isBuild) {
		const totalPages = await buildSite(runHooks)
		const endTime = performance.now()
		const duration = endTime - startTime
		const timeString = duration > 1000 ? `${(duration / 1000).toFixed(2)}s` : `${Math.round(duration)}ms`
		const pageLabel = totalPages === 1 ? 'page' : 'pages'
		console.log()
		logger.success(
			`Build complete! Processed ${style.bold(totalPages)} ${pageLabel} in ${style.bold(timeString)}.`
		)
		if (deployment) runDeployment(deployment, cli.argv['dry-run'])
		return
	}
	cli.showHelp()
	process.exit(1)
}

main().catch((err) => {
	console.error(err)
	process.exitCode = 1
})
