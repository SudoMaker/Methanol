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

import { normalizeBasePrefix } from './base.js'
import { stripBasePrefix } from './html/utils.js'
import { routeFromRelativePath, routesForRequest } from './routes.js'

// Resolve source references and published clean URLs with the same aliases
// as the preview server. A directory index and a sibling page may coexist.
export function documentLink(href, page, context) {
	if (!href || URL.canParse(href) || href.startsWith('//')) return
	const url = URL.parse(href, new URL(page.routePath, 'https://methanol.invalid'))
	if (!url || url.origin !== 'https://methanol.invalid') return
	let path, anchor
	try {
		path = decodeURIComponent(url.pathname)
		anchor = decodeURIComponent(url.hash.slice(1))
	} catch {
		return { invalid: true }
	}
	if (href.startsWith('/')) path = stripBasePrefix(path, normalizeBasePrefix(context.site.base))
	const routes = path.endsWith('.md') || path.endsWith('.mdx')
		? [routeFromRelativePath(path.slice(1))]
		: routesForRequest(path)
	for (const route of routes) {
		const target = context.pagesByRoute.get(route)
		if (target) return { url, path, route, target, anchor }
		if (context.htmlByRoute.has(route)) return { url, path, route, anchor }
	}
	// /guide/ asks the host for guide/index.html. If only guide.html
	// exists, offer its clean URL without changing the published route.
	const alternative = path.endsWith('/') && context.pagesByRoute.get(path.slice(0, -1))
	return { url, path, alternative }
}
