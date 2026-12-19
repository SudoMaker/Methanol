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

export const isIgnoredEntry = (name) => name.startsWith('.') || name.startsWith('_')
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

export const htmlFileForRoute = (route) =>
	route.slice(1) + (route.endsWith('/') ? 'index.html' : '.html')

// A clean URL can refer to a page or directory. An explicit filename or
// trailing slash requests only that exact output.
export const routesForRequest = (pathname) => {
	if (pathname.endsWith('.html')) return [routeFromRelativePath(pathname.slice(1))]
	if (pathname.endsWith('/index')) return [pathname.slice(0, -5)]
	if (pathname.endsWith('/')) return [pathname]
	return [pathname, pathname + '/']
}
