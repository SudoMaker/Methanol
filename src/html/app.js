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

import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { Parser } from 'htmlparser2'
import { createRenderer } from 'refui/renderer'
import { HTMLRenderer } from '../renderer.js'
import { state } from '../state.js'
import { withBase } from '../config.js'
import { hashMd5 } from '../files.js'
import { scanRenderedHtml, rewriteHtmlContent } from './worker-html.js'

// Separate the theme's regions while they're still rEFui nodes. Wait for
// Suspense and head portals before detaching them. Even a theme with no
// explicit outlets produces separate head and body fragments.
export function createAppRenderer() {
	const host = HTMLRenderer.nodeOps
	const outlets = new Set()
	const persistent = new Set()
	const hydration = []
	let head, body
	const renderer = createRenderer({
		...host,
		createNode(name) {
			const node = host.createNode(name)
			if (name === 'head') head = node
			if (name === 'body') body = node
			return node
		},
		setProps(node, props) {
			host.setProps(node, props)
			if (props['data-methanol-outlet'] != null && props['data-methanol-outlet'] !== false) outlets.add(node)
			if (props['data-methanol-persist'] != null && props['data-methanol-persist'] !== false) persistent.add(node)
			if ('data-rfrm' in props) hydration.push(node)
		}
	}, HTMLRenderer.id)

	function split(root) {
		if (!head || !body) throw new Error('App themes require a head and body')
		for (const node of [...outlets, ...persistent]) {
			if (outlets.has(node) && persistent.has(node)) throw new Error('A persistent element cannot be an app outlet')
			for (let parent = host.getParent(node); parent; parent = host.getParent(parent)) {
				if (outlets.has(parent) || persistent.has(parent)) throw new Error('App outlets must be disjoint from each other and persistent regions')
			}
		}
		// A control outside both kinds of region belongs to the body. Replacing
		// only the outlets would leave its disposed DOM behind after navigation.
		const fullBody = !outlets.size || hydration.some(node => {
			for (let parent = host.getParent(node); parent; parent = host.getParent(parent)) {
				if (outlets.has(parent) || persistent.has(parent)) return false
			}
			return true
		})
		const nodes = fullBody ? [head, body] : [head, ...outlets]
		const parts = nodes.map((node, index) => {
			host.insertBefore(host.rawHTML(`<!--methanol-slot-${index}-->`), node)
			host.removeNode(node)
			return host.serialize(node)
		})
		return { layout: host.serialize(root), parts, fullBody }
	}
	return { renderer, split }
}

export async function prepareArticle({ layout, parts, fullBody }, routePath) {
	const regions = await Promise.all([...parts, layout].map((html, i) =>
		scanRenderedHtml(html, routePath, { appRegion: i === 0 ? 'head' : 'body' })))
	const head = regions[0]
	if (head.plan.navigation !== 'app') throw new Error('App themes require ExtraHead in the head')
	const scan = {
		pageScript: head.scan.pageScript,
		// Keep theme link attributes (such as media and preload) so startup
		// can reuse the same nodes when the first article arrives.
		links: [...head.plan.icons, ...head.plan.styles]
			.filter(link => link.href.startsWith('/'))
			.map(({ attrs }) => ({ ...attrs, href: withBase(attrs.href) })),
		scripts: regions.flatMap(region => region.scan.scripts),
		styles: regions.flatMap(region => region.scan.styles),
		assets: regions.flatMap(region => region.scan.assets)
	}
	return { routePath, regions, fullBody, scan }
}

export function encodeArticle({ regions, routePath, fullBody }, resources, fragments) {
	const output = regions.map(({ html, plan }) => rewriteHtmlContent(html, plan, routePath, resources, true))
	const frame = output.pop()
	// Components can resolve in any order. Follow the final DOM order when
	// pairing the shared layout chunks with their replacements.
	const slots = new Map(output.map((part, index) => [`methanol-slot-${index}`, part]))
	const chunks = []
	const parts = []
	const shared = new Set()
	let cursor = 0
	const parser = new Parser({
		onopentag(name, attrs) {
			const href = attrs['data-methanol-fragment']
			if (href) shared.add(href)
		},
		oncomment(value) {
			if (!slots.has(value)) return
			chunks.push(frame.slice(cursor, parser.startIndex))
			parts.push(slots.get(value))
			cursor = parser.endIndex + 1
		}
	})
	parser.end(frame)
	if (parts.length !== output.length || parts[0] !== output[0]) throw new Error(`Invalid app layout for ${routePath}`)
	chunks.push(frame.slice(cursor))
	// Without outlets the only remaining layout is the document wrapper.
	// Keep it with the head and body instead of making a request for a few bytes.
	if (fullBody) return gzipSync(Buffer.from(JSON.stringify({ fullBody, frame: chunks, parts })))
	const json = JSON.stringify(chunks)
	const layout = hashMd5(json)
	fragments.set(`assets/navigation/${layout}.json`, json)
	// The first visit can start the menu fetch alongside the layout. Keep
	// these dependencies local to the article, independent of site size.
	const article = { layout, parts }
	if (shared.size) article.fragments = [...shared]
	return gzipSync(Buffer.from(JSON.stringify(article)))
}

export async function writeAppShell({ site }, { commonScripts, commonLinks }, resources) {
	const { c, serialize } = HTMLRenderer
	const base = withBase('/')
	const shell = await state.USER_THEME.appShell?.({ site, withBase, HTMLRenderer })
	const html = '<!DOCTYPE html>' + serialize(c('html', null,
		c('head', null,
			c('meta', { charset: 'UTF-8' }),
			c('meta', { name: 'viewport', content: 'width=device-width, initial-scale=1' }),
			c('title', null, site.name),
			state.LLMS_ENABLED && c('link', { rel: 'describedby', href: withBase('/llms.txt') }),
			c('meta', { name: 'methanol-navigation', content: 'app', 'data-base': base }),
			site.pwa.enabled && c('link', { rel: 'manifest', href: site.pwa.manifestHref }),
			...commonLinks.map(attrs => c('link', attrs)),
			...Array.from(commonScripts, src => c('script', { type: 'module', src: withBase(src) })),
			shell?.head
		),
		c('body', null, shell?.body, c('noscript', null, 'Enable JavaScript to read this site.'))
	))
	const { plan } = await scanRenderedHtml(html, '/')
	await writeFile(resolve(state.DIST_DIR, 'index.html'), rewriteHtmlContent(html, plan, '/', resources))
}
