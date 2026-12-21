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

import { spawnSync } from 'node:child_process'
import { delimiter, resolve, sep } from 'node:path'
import { logger } from './logger.js'

export function deploymentCommand(hosting, distDir, deploy = {}, flags = {}) {
	if (!hosting) throw new Error('Choose a deployment host with --hosting or set hosting in your config.')
	const project = flags.project ?? deploy.project
	const branch = flags.branch ?? deploy.branch
	const previewName = flags['preview-name']
	const target = flags.target ?? deploy.target
	for (const [name, value] of Object.entries({ project, branch, previewName, target })) {
		if (value != null && (typeof value !== 'string' || !value.trim() || value.startsWith('-'))) {
			throw new Error(`Invalid deployment ${name}.`)
		}
	}
	const workers = hosting === 'cloudflare-workers'
	if (flags.prod && !workers && hosting !== 'netlify' && hosting !== 'vercel') {
		throw new Error('--prod applies only to Cloudflare Workers, Netlify and Vercel. Cloudflare Pages uses its production branch.')
	}
	if (branch && hosting !== 'cloudflare-pages') throw new Error('--branch applies only to Cloudflare Pages.')
	if (previewName && (!workers || flags.prod)) throw new Error('--preview-name applies only to Cloudflare Workers previews.')
	if (workers || ['cloudflare-pages', 'netlify', 'vercel'].includes(hosting)) {
		if (target) throw new Error('Use --project for a cloud deployment.')
		if (!project) throw new Error('Specify the destination with --project or deploy.project.')
		if (workers) {
			// Directory deployments read the Worker name from cloudflare.config.ts.
			// The --worker option only selects a Worker from prebuilt Build Output.
			if (flags.prod) return ['cf', 'deploy', distDir]
			const args = ['cf', 'previews', 'deploy', distDir]
			if (previewName) args.push('--preview-name', previewName)
			return args
		}
		if (hosting === 'cloudflare-pages') {
			const args = ['wrangler', 'pages', 'deploy', distDir, '--project-name', project]
			if (branch) args.push('--branch', branch)
			return args
		}
		const production = flags.prod ? ['--prod'] : []
		if (hosting === 'netlify') return ['netlify', 'deploy', '--dir', distDir, '--no-build', '--site', project, ...production]
		return ['vercel', 'deploy', distDir, '--project', project, ...production]
	}

	if (project) throw new Error('Use --target for a self-hosted deployment.')
	if (!target) throw new Error('Specify the rsync destination with --target or deploy.target.')
	// The web server reads these snippets from its own configuration.
	const args = ['rsync', '-rt']
	if (hosting === 'nginx') args.push('--exclude=/nginx.conf')
	if (hosting === 'caddy') args.push('--exclude=/Caddyfile')
	return [...args, '--', distDir + sep, target]
}

export function runDeployment([command, ...args], dryRun, cwd) {
	if (dryRun) {
		if (cwd) logger.info(`Working directory: ${cwd}`)
		logger.info(`Dry run. No upload. ${command} ${JSON.stringify(args)}`)
		return
	}
	const localBin = resolve('node_modules/.bin')
	const result = spawnSync(command, args, {
		cwd,
		stdio: 'inherit',
		env: { ...process.env, PATH: localBin + delimiter + process.env.PATH }
	})
	if (result.error?.code === 'ENOENT') throw new Error(`Cannot find ${command}. Install it locally or put it on PATH.`)
	if (result.error) throw result.error
	if (result.status !== 0) throw new Error(`${command} exited with ${result.signal || result.status}.`)
}
