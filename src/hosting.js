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

import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { serverConfig } from './hosting-servers.js'
import { logger } from './logger.js'

export function hostingRules({ hosting, base, navigation }) {
	const app = navigation === 'app'
	// The generator interpolates the normalized base as a literal token in
	// several config languages. Do not allow host directives or wildcards.
	if (!/^\/[a-zA-Z0-9_./~-]*$/.test(base)) {
		throw new Error('Hosting rules require a simple URL base such as / or /docs/.')
	}
	switch (hosting) {
	case 'cloudflare-pages':
		// Pages already falls back to index.html. A wildcard in _redirects
		// would take priority over existing files, including the articles.
		return null
	case 'netlify':
		return app ? { name: '_redirects', content: `${base}* ${base}index.html 200\n` } : null
	case 'vercel': {
		const config = { cleanUrls: true }
		if (app) {
			config.rewrites = [{
				source: base + '(.*)',
				has: [{ type: 'header', key: 'accept', value: '.*text/html.*' }],
				destination: base
			}]
		}
		return { name: 'vercel.json', content: JSON.stringify(config, null, 2) + '\n' }
	}
	default:
		return serverConfig(hosting, { base, navigation })
	}
}

export async function writeHostingRules(site, publicDir) {
	const file = hostingRules(site)
	if (!file) {
		if (site.hosting === 'cloudflare-pages' && site.navigation === 'app') {
			if (existsSync(join(site.distDir, '404.html'))) {
				throw new Error('Cloudflare Pages disables the app fallback when 404.html exists. Use a Markdown or MDX error page.')
			}
			logger.info('Cloudflare Pages uses its built-in index.html fallback.')
		}
		return
	}
	// Dotfiles such as .htaccess can be omitted by the public asset copier.
	if (publicDir && existsSync(join(publicDir, file.name))) {
		throw new Error(`Found public/${file.name}. Remove the hosting preset to keep your own rules.`)
	}
	const path = join(site.distDir, file.name)
	await writeFile(path, file.content, { flag: 'wx' })
	logger.success(`Wrote hosting rules to ${path}`)
}
