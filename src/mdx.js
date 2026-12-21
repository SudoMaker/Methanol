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

import { HTMLRenderer } from './renderer.js'
import { createAppRenderer } from './html/app.js'
import { Suspense, nextTick } from 'refui'
import { createPortal } from 'refui/extras'
import { existsSync } from 'fs'
import { resolve, parse, relative } from 'node:path'
import { normalizePath } from './path-utils.js'
import { containsPath } from './files.js'
import { state } from './state.js'
import { withBase } from './config.js'
import { cached } from './utils.js'
import { resetReframeRenderCount, setReframeHydrationEnabled, getReframeHydrationEnabled } from './components.js'

const resolveRewindInject = cached(() =>
	HTMLRenderer.rawHTML(`<script type="module" src="${withBase('/.methanol_virtual_module/inject.js')}"></script>`)
)
const RWND_FALLBACK = HTMLRenderer.rawHTML(
	'<script>if(!window.$$rfrm){var l=[];var r=function(k,i,p){l.push([k,i,p,document.currentScript])};r.$$loaded=l;window.$$rfrm=r}</script>'
)

let cachedHeadAssets = null
let cachedSiteHeadAssets = null

const resolveUserHeadAssets = () => {
	if (cachedHeadAssets) {
		return cachedHeadAssets
	}
	const assets = []
	const pagesDir = state.PAGES_DIR
	if (!pagesDir) return assets
	if (existsSync(resolve(pagesDir, 'style.css'))) {
		assets.push(HTMLRenderer.c('link', { rel: 'stylesheet', href: withBase('/style.css') }))
	}
	if (existsSync(resolve(pagesDir, 'index.js'))) {
		assets.push(HTMLRenderer.c('script', { type: 'module', src: withBase('/index.js') }))
	} else if (existsSync(resolve(pagesDir, 'index.ts'))) {
		assets.push(HTMLRenderer.c('script', { type: 'module', src: withBase('/index.ts') }))
	}
	if (state.CURRENT_MODE === 'production') {
		cachedHeadAssets = assets
	}
	return assets
}

const resolvePageHeadAssets = (page) => {
	const root = page.source === 'theme' ? state.THEME_PAGES_DIR : state.PAGES_DIR
	if (!containsPath(root, page.path)) return []
	const { dir, name } = parse(page.path)
	const base = resolve(dir, name)
	const assets = []
	const href = path => withBase(`/${normalizePath(relative(root, path))}`)
	const css = base + '.css'
	// Root style.css and index.js / index.ts already apply to every page.
	if (css !== resolve(state.PAGES_DIR, 'style.css') && existsSync(css)) {
		assets.push(HTMLRenderer.c('link', { rel: 'stylesheet', href: href(css) }))
	}
	for (const ext of ['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts']) {
		const script = base + ext
		if (!existsSync(script)) continue
		if (script !== resolve(state.PAGES_DIR, 'index.js') && script !== resolve(state.PAGES_DIR, 'index.ts')) {
			assets.push(state.NAVIGATION === 'static'
				? HTMLRenderer.c('script', { type: 'module', src: href(script) })
				: HTMLRenderer.c('meta', { name: 'methanol-page', content: href(script) }))
		}
		break
	}
	return assets
}

const resolveSiteHeadAssets = (ctx) => {
	if (cachedSiteHeadAssets) {
		return cachedSiteHeadAssets
	}
	const assets = []
	const site = ctx?.site || {}
	const feed = site.feed
	if (feed?.enabled && feed.href) {
		const label = feed.atom ? 'Atom' : 'RSS'
		const name = typeof site.name === 'string' && site.name.trim() ? site.name : 'Site'
		const type = feed.atom ? 'application/atom+xml' : 'application/rss+xml'
		assets.push(
			HTMLRenderer.c('link', {
				rel: 'alternate',
				type,
				title: `${name} ${label}`,
				href: feed.href
			})
		)
	}
	const pwa = site.pwa
	if (state.CURRENT_MODE === 'production' && pwa?.enabled && pwa.manifestHref) {
		assets.push(HTMLRenderer.c('link', { rel: 'manifest', href: pwa.manifestHref }))
	}
	if (state.CURRENT_MODE === 'production') {
		cachedSiteHeadAssets = assets
	}
	return assets
}

const buildPageContext = (page, pagesContext) => {
	const { routePath, path } = page
	const getSiblings = () => pagesContext.getSiblings(routePath)
	page.getSiblings = getSiblings
	return {
		routePath,
		routeHref: page.routeHref,
		path,
		page,
		pages: pagesContext.pages,
		pagesByRoute: pagesContext.pagesByRoute,
		languages: pagesContext.languages,
		language: pagesContext.getLanguageForRoute(routePath),
		site: pagesContext.site,
		sharedMarkup: pagesContext.sharedMarkup,
		getSiblings,
		withBase,
		get pagesTree() {
			return pagesContext.getPagesTree(routePath)
		}
	}
}

// The TOC is in document order. A shallower heading takes precedence.
const findTitleFromToc = (toc = []) => {
	let first
	const visit = nodes => {
		for (const node of nodes) {
			if (!first || node.depth < first.depth) first = node
			if (first.depth === 1) return
			if (node.children) visit(node.children)
		}
	}
	visit(toc)
	return first?.value
}

export const compilePageMdx = async (page, pagesContext, { refreshPagesTree = true } = {}) => {
	const { evaluatePage } = await import('./mdx-compiler.js')
	const ctx = buildPageContext(page, pagesContext)
	const mdxModule = await evaluatePage(page, ctx)
	page.toc = mdxModule.toc
	if (page.frontmatter.title == null) {
		const title = findTitleFromToc(page.toc)
		if (title && title !== page.title) {
			page.title = title
			if (refreshPagesTree) pagesContext.refreshPagesTree()
		}
	}
	pagesContext.setDerivedTitle(page)
	return { ctx, mdxComponent: mdxModule.default }
}

const serializePage = async (content, app) => {
	const renderer = app?.renderer ?? HTMLRenderer
	const root = await new Promise((resolve, reject) => {
		const result = renderer.c(Suspense, {
			onLoad() {
				nextTick(() => resolve(result))
			},
			catch({ error }) {
				reject(error)
			}
		}, content)
	})
	return app ? app.split(root) : HTMLRenderer.serialize(root)
}

const passThrough = (_, ...children) => children

export const renderHtml = async ({ ctx, mdxComponent }, components, capture) => {
	resetReframeRenderCount()
	if (ctx.page.markdown) ctx.captureMarkdown = capture?.record ?? passThrough
	components = { MarkdownFallback: capture?.MarkdownFallback ?? passThrough, ...components }

	const [Head, Outlet] = createPortal()
	const ExtraHead = () => {
		return [
			resolveRewindInject(),
			...resolveUserHeadAssets(),
			...resolvePageHeadAssets(ctx.page),
			...resolveSiteHeadAssets(ctx),
			...(ctx.page.markdown ? [
				HTMLRenderer.c('link', { rel: 'alternate', type: 'text/markdown', href: ctx.page.markdown }),
				HTMLRenderer.c('link', { rel: 'describedby', href: ctx.page.llmsIndex })
			] : []),
			Outlet(),
			state.NAVIGATION === 'static' ? RWND_FALLBACK : HTMLRenderer.c('meta', {
				name: 'methanol-navigation',
				content: state.NAVIGATION,
				'data-base': withBase('/'),
				'data-route': ctx.routeHref
			})
		]
	}

	const PageContent = ({ components: extraComponents, ...props }, ...children) =>
		mdxComponent({
			children,
			...props,
			components: {
				...components,
				...extraComponents,
				head: Head,
				Head
			}
		})

	const template = state.USER_THEME.template
	const app = state.NAVIGATION === 'app' && state.CURRENT_MODE === 'production' ? createAppRenderer() : null

	return serializePage(template({
		ctx,
		page: ctx.page,
		withBase,
		PageContent,
		ExtraHead,
		HTMLRenderer: app?.renderer ?? HTMLRenderer,
		components
	}), app)
}

export const renderPageContent = async ({ ctx, mdxComponent }, components) => {
	const prevHydration = getReframeHydrationEnabled()
	const prevThemeHydration = state.THEME_ENV?.getHydrationEnabled?.()
	setReframeHydrationEnabled(false)
	state.THEME_ENV?.setHydrationEnabled?.(false)
	if (ctx?.page.markdown) ctx.captureMarkdown = passThrough
	// Feeds have no document head or Markdown sidecar.
	const Head = () => null
	const PageContent = () => mdxComponent({ components: { MarkdownFallback: passThrough, ...components, Head, head: Head } })

	try {
		return await serializePage(PageContent)
	} finally {
		setReframeHydrationEnabled(prevHydration)
		if (prevThemeHydration != null) {
			state.THEME_ENV?.setHydrationEnabled?.(prevThemeHydration)
		}
	}
}
