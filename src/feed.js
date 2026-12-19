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

import { containsPath } from './files.js'
import { dirname, resolve } from 'path'
import { mkdir, writeFile } from 'fs/promises'
import { state } from './state.js'
import { HTMLRenderer } from './renderer.js'
import { extractExcerpt } from './text-utils.js'
import { withBase } from './config.js'
import { logger } from './logger.js'
import { setReframeHydrationEnabled, getReframeHydrationEnabled } from './components.js'
import RssFeed from './templates/rss-feed.jsx'
import AtomFeed from './templates/atom-feed.jsx'

const DEFAULT_RSS_LIMIT = 10

const isAbsoluteUrl = (value) =>
	typeof value === 'string' && /^https?:\/\//i.test(value.trim())

const ensureDir = async (dir) => {
	await mkdir(dir, { recursive: true })
}

const resolveFeedOutputPath = (distDir, path) => {
	const root = resolve(distDir)
	const outPath = resolve(root, path.replace(/^\/+/, ''))
	if (root === outPath || !containsPath(root, outPath)) {
		throw new Error(`Feed path must resolve to a file inside the output directory: ${path}`)
	}
	return outPath
}

const resolveFeedLimit = (options) => {
	return typeof options?.limit === 'number' && Number.isFinite(options.limit)
		? Math.max(0, Math.floor(options.limit))
		: DEFAULT_RSS_LIMIT
}

const wrapCdata = (value) => {
	const text = value == null ? '' : String(value)
	if (!text) return ''
	const trimmed = text.trim()
	if (trimmed.startsWith('<![CDATA[') && trimmed.endsWith(']]>')) {
		return trimmed
	}
	return `<![CDATA[${text.replace(/]]>/g, ']]]]><![CDATA[>')}]]>`
}

const resolveSiteUrl = (options, site) => {
	if (options?.siteUrl) return options.siteUrl
	if (state.SITE_BASE) return state.SITE_BASE
	if (site?.base) return site.base
	return null
}

const buildItem = (page, siteUrl, htmlContent = null, isAtom = false, siteOwner = null) => {
	if (!page) return null
	const href = page.routeHref || withBase(page.routePath)
	if (!href) return null
	const link = new URL(href, siteUrl).href
	const title = page.title || page.name || page.routePath || link
	const description = extractExcerpt(page)
	const contentSource = htmlContent ?? page.content ?? ''
	const content = contentSource
		? (isAtom
			? contentSource
			: HTMLRenderer.rawHTML(wrapCdata(contentSource)))
		: null
	const authorValue = page.frontmatter?.author
	const author = Array.isArray(authorValue)
		? authorValue.filter(Boolean).join(', ')
		: authorValue || siteOwner || null
	const pubDate = page.date ? new Date(page.date).toUTCString() : null
	const updated = page.date ? new Date(page.date).toISOString() : null
	return {
		title,
		link,
		description,
		content,
		author,
		pubDate,
		updated
	}
}

const getSortTime = (page) => {
	const value = page?.date
	if (!value) return 0
	const time = Date.parse(value)
	return Number.isNaN(time) ? 0 : time
}

export const selectFeedPages = (pages, options) => {
	const limit = resolveFeedLimit(options)
	if (!limit) return []
	return (Array.isArray(pages) ? pages : [])
		.filter((page) => page && !page.hidden && !page.hiddenByParents)
		.sort((a, b) => getSortTime(b) - getSortTime(a))
		.slice(0, limit)
}

const renderFeed = (template, site, items) => {
	const prevHydration = getReframeHydrationEnabled()
	const prevThemeHydration = state.THEME_ENV?.getHydrationEnabled?.()
	setReframeHydrationEnabled(false)
	state.THEME_ENV?.setHydrationEnabled?.(false)
	try {
		return HTMLRenderer.serialize(HTMLRenderer.c(template, { site, items }))
	} finally {
		setReframeHydrationEnabled(prevHydration)
		if (prevThemeHydration != null) {
			state.THEME_ENV?.setHydrationEnabled?.(prevThemeHydration)
		}
	}
}

export const generateRssFeed = async (pagesContext, rssContent) => {
	if (!state.RSS_ENABLED) return null
	const options = state.RSS_OPTIONS || {}
	const site = pagesContext?.site || state.USER_SITE || {}
	const siteUrl = resolveSiteUrl(options, site)
	if (!isAbsoluteUrl(siteUrl)) {
		logger.warn('Feed skipped: site.base must be an absolute URL (e.g. https://example.com/).')
		return null
	}
	const isAtom = options.atom === true
	const path = site.feed.path
	const now = new Date()
	const finalSite = {
		name: site.name,
		title: Object.prototype.hasOwnProperty.call(options, 'title') ? options.title : site.name,
		description: Object.prototype.hasOwnProperty.call(options, 'description') ? options.description : site.description,
		language: Object.prototype.hasOwnProperty.call(options, 'language') ? options.language : (site.language || site.lang),
		url: siteUrl,
		feedUrl: new URL(site.feed.href, siteUrl).href,
		generator: 'Methanol',
		lastBuildDate: now.toUTCString(),
		updated: now.toISOString()
	}
	const pages = selectFeedPages(pagesContext?.pages || [], options)
	const siteOwner = site.owner || null
	const items = pages.map((page) => buildItem(page, siteUrl, rssContent.get(page.path), isAtom, siteOwner))
	const xml = renderFeed(isAtom ? AtomFeed : RssFeed, finalSite, items)
	const outPath = resolveFeedOutputPath(state.DIST_DIR, path)
	await ensureDir(dirname(outPath))
	await writeFile(outPath, xml)
	logger.success(`${isAtom ? 'Atom' : 'RSS'} feed generated: ${path} (${items.length} ${items.length === 1 ? 'item' : 'items'})`)
	return { path, count: items.length }
}
