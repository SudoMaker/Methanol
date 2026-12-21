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
import { normalizePath } from './path-utils.js'
import { containsPath } from './files.js'
import { articleFile, htmlFileForRoute } from './base.js'

export const requestPath = (url, prefix) => {
	try {
		const pathname = decodeURIComponent(new URL(url, 'http://methanol').pathname)
		if (!prefix) return pathname
		if (pathname === prefix) return '/'
		return pathname.startsWith(prefix + '/') ? pathname.slice(prefix.length) : null
	} catch {
		return null
	}
}

export const isIgnoredSource = name => name === 'node_modules' || name.startsWith('.')
export const isIgnoredEntry = name => isIgnoredSource(name) || name.startsWith('_')
export const isPageFile = (name) => ['.md', '.mdx', '.html'].includes(posix.extname(name))

export const routeFromRelativePath = (relativePath) => {
	const { dir, name } = posix.parse(relativePath)
	const prefix = dir ? '/' + dir : ''
	return prefix + '/' + (name === 'index' ? '' : name)
}

export const routePathFromFile = (path, pagesDir) => {
	if (!containsPath(pagesDir, path)) return null
	const rel = normalizePath(relative(pagesDir, path))
	if (rel.split('/').some(isIgnoredEntry) || !isPageFile(rel)) return null
	return routeFromRelativePath(rel)
}

export { htmlFileForRoute }

// Ordinary articles have predictable URLs. Only ambiguous paths need to
// travel with the client and service worker.
export function appRouteRules({ pagesAll, htmlByRoute, site }, publicFiles) {
	const base = new URL(site.base || '/', 'http://methanol')
	const paths = pagesAll.map(page => new URL(page.routeHref, base).pathname)
	const files = new Set(paths.map(path => '/' + htmlFileForRoute(path)))
	const standalone = new Set(Array.from(htmlByRoute.keys(), path => new URL(htmlFileForRoute(path), base).pathname))
	for (const file of publicFiles) {
		if (!file.endsWith('.html') && posix.extname(file)) continue
		const pathname = new URL(file, base).pathname
		// Rendered HTML is written after public assets. App builds only
		// replace the root index, while hybrid builds write every page.
		if (site.navigation === 'app' ? file === 'index.html' : files.has(pathname)) continue
		standalone.add(pathname)
	}
	for (const file of standalone) {
		if (!file.endsWith('/index.html')) continue
		const alias = file.slice(0, -'/index.html'.length)
		if (!files.has(alias + '.html')) standalone.add(alias)
	}
	const directories = []
	const dotted = []
	for (const path of paths) {
		if (path.endsWith('/')) {
			const alias = path.slice(0, -1)
			if (alias && !standalone.has(alias + '.html') && articleFile(alias, file => files.has(file)) === path + 'index.html') {
				directories.push(alias)
			}
		} else if (posix.basename(path).includes('.')) dotted.push(path)
	}
	return { directories, dotted, standalone: [...standalone].sort() }
}

// A clean URL can refer to a page or directory. An explicit filename or
// trailing slash requests only that exact output.
export const routesForRequest = (pathname) => {
	if (pathname.endsWith('.html')) return [routeFromRelativePath(pathname.slice(1))]
	if (pathname.endsWith('/index')) return [pathname.slice(0, -5)]
	if (pathname.endsWith('/')) return [pathname]
	return [pathname, pathname + '/']
}
