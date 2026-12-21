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

import { DOCTYPE_HTML } from 'methanol'
import { Header, SidebarTools } from './header.jsx'
import { renderToc } from '../components/ThemeToCContainer.static.jsx'
import { renderNavTree } from './nav-tree.jsx'

const PAGE_TEMPLATE = async ({ PageContent, ExtraHead, components, ctx, withBase }) => {
	const page = ctx.page
	const pagesByRoute = ctx.pagesByRoute
	const pages = ctx.pages || []
	const pagesTree = ctx.pagesTree || []
	const siteName = ctx.site.name || 'Methanol Site'
	const title = page.title || siteName
	const baseHref =
		page.routePath === '/404' || page.routePath === '/offline' ? ctx.site.base || '/' : null
	const toc = page.toc?.length ? renderToc(page.toc) : null
	const hasToc = Boolean(toc)
	const layoutClass = hasToc ? 'layout-container' : 'layout-container no-toc'
	const { ThemeToCContainer } = components
	const rootPage = pagesByRoute.get('/') || pages.find((entry) => entry.routePath === '/')
	const pageFrontmatter = page.frontmatter || {}
	const rootFrontmatter = rootPage?.frontmatter || {}
	const themeLogo = '/logo.png'
	const themeFavIcon = '/favicon.png'
	const logo = pageFrontmatter.logo ?? rootFrontmatter.logo ?? ctx.site.logo ?? themeLogo
	const favicon = pageFrontmatter.favicon ?? rootFrontmatter.favicon ?? ctx.site.favicon ?? themeFavIcon
	const excerpt = pageFrontmatter.excerpt ?? `${title} | ${siteName} - Powered by Methanol`
	const _ogTitle = pageFrontmatter.ogTitle ?? title ?? null
	const ogTitle = _ogTitle ? `${_ogTitle} | ${siteName}` : null
	const ogDescription = pageFrontmatter.ogDescription ?? excerpt ?? null
	const ogImage = pageFrontmatter.ogImage ?? null
	const ogUrl = pageFrontmatter.ogUrl ?? null
	const twitterTitle = pageFrontmatter.twitterTitle ?? ogTitle
	const twitterDescription = pageFrontmatter.twitterDescription ?? ogDescription ?? excerpt
	const twitterImage = pageFrontmatter.twitterImage ?? ogImage
	const twitterCard = pageFrontmatter.twitterCard ?? (twitterImage ? 'summary_large_image' : null)
	const siblings = page.getSiblings()
	const prevPage = siblings?.prev || null
	const nextPage = siblings?.next || null
	const languageCode = pageFrontmatter.langCode ?? ctx.language?.code ?? rootFrontmatter.langCode ?? 'en'
	const htmlLang = typeof languageCode === 'string' && languageCode.trim() ? languageCode : 'en'
	const pagefindEnabled = ctx.site.pagefind?.enabled !== false
	const repoBase = ctx.site.repoBase
	const sourceUrl = pageFrontmatter.sourceURL
	const editUrl = sourceUrl || (repoBase && page.relativePath ? new URL(page.relativePath, repoBase).href : null)
	const updated = page.stats?.updatedAt
	const navigation = ctx.site.navigation
	const root = pagesTree.find(node => node.isIndex && !node.dir)
	// A hidden branch is visible only to the page that needs it.
	const hiddenBranch = page.hiddenByParent && page.hiddenByParent !== root?.routePath
	const share = ctx.site.mode === 'production' && navigation !== 'static' && !baseHref && !hiddenBranch && (!page.hidden || page.isRoot)
	const fragment = share ? await ctx.sharedMarkup(pagesTree, () => renderNavTree(pagesTree, root?.routePath || '/')) : null

	return (
		<>
			{DOCTYPE_HTML}
			<html lang={htmlLang}>
				<head>
					<meta charset="UTF-8" />
					<meta name="viewport" content="width=device-width, initial-scale=1" />
					<meta name="theme-color" content="#ffffff" data-scheme="light" media="(prefers-color-scheme: light)" />
					<meta name="theme-color" content="#111214" data-scheme="dark" media="(prefers-color-scheme: dark)" />
					<title>
						{title} | {siteName}
					</title>
					{baseHref && navigation !== 'app' ? <base href={baseHref} /> : null}
					{favicon ? <link rel="icon" href={withBase(favicon)} /> : null}
					<meta name="description" content={excerpt} />
					{ogTitle ? <meta property="og:title" content={ogTitle} /> : null}
					{ogDescription ? <meta property="og:description" content={ogDescription} /> : null}
					{ogImage ? <meta property="og:image" content={ogImage} /> : null}
					{ogUrl ? <meta property="og:url" content={ogUrl} /> : null}
					{twitterCard ? <meta name="twitter:card" content={twitterCard} /> : null}
					{twitterTitle ? <meta name="twitter:title" content={twitterTitle} /> : null}
					{twitterDescription ? <meta name="twitter:description" content={twitterDescription} /> : null}
					{twitterImage ? <meta name="twitter:image" content={twitterImage} /> : null}
					<link
						rel="preload stylesheet"
						as="style"
						href="/.methanol_theme_default/style.css"
					/>
					<script type="module" src="/.methanol_theme_default/theme-prepare.js"></script>
					<ExtraHead />
				</head>
				<body>
					<a class="skip-link" href="#main">Skip to content</a>
					<Header ctx={ctx} siteName={siteName} logo={withBase(logo)} home={ctx.language?.routeHref || withBase('/')} components={components} hasToc={hasToc} />
					<div class={layoutClass}>
						<nav class="sidebar" id="site-nav" aria-label="Documentation" data-methanol-persist={fragment}>
							<div class="nav-scroll" data-root={root?.routeHref || withBase('/')}>
								<div class="panel-title">
									<svg viewBox="0 0 24 24" aria-hidden="true">
										<path d="M12 6Q7 3 2 5v14q5-2 10 1q5-3 10-1V5q-5-2-10 1v14" />
									</svg>
									Documentation
								</div>
								<ul data-depth="0" data-methanol-fragment={fragment}>
									{fragment && navigation === 'app' ? null : await renderNavTree(pagesTree, page.routePath)}
								</ul>
							</div>
							<SidebarTools ctx={ctx} />
						</nav>
						<main id="main" class="main-content" data-methanol-outlet={fragment ? '' : null}>
							<article class="prose" data-pagefind-body={pagefindEnabled ? '' : null}>
								<PageContent />
							</article>
							{prevPage || nextPage ? (
								<nav class="page-nav" aria-label="Adjacent pages">
									{prevPage ? (
										<a rel="prev" href={prevPage.routeHref}>
											<span>Previous</span>
											{prevPage.title || prevPage.routeHref}
										</a>
									) : null}
									{nextPage ? (
										<a rel="next" href={nextPage.routeHref}>
											<span>Next</span>
											{nextPage.title || nextPage.routeHref}
										</a>
									) : null}
								</nav>
							) : null}
							<footer class="page-meta">
								{editUrl ? <a href={editUrl} target="_blank" rel="noopener noreferrer">Edit this page</a> : null}
								{updated ? (
									<time datetime={updated}>
										Updated {new Date(updated).toLocaleDateString('en', { dateStyle: 'medium', timeZone: 'UTC' })}
									</time>
								) : null}
								<div class="page-credits">
									{ctx.site.copyright ? <span data-pagefind-ignore="">{ctx.site.copyright}</span> : null}
									<span>Powered by <a href="https://methanol.sudomaker.com/">Methanol</a></span>
								</div>
							</footer>
						</main>
						{hasToc ? (
							<nav id="page-nav" aria-label="On this page" data-methanol-outlet={fragment ? '' : null}>
								<div class="panel-title">
									<svg viewBox="0 0 24 24" aria-hidden="true">
										<path d="M3 6h18M3 12h12M3 18h15" />
									</svg>
									On this page
								</div>
								<ThemeToCContainer>{...toc}</ThemeToCContainer>
							</nav>
						) : null}
					</div>
				</body>
			</html>
		</>
	)
}

export default PAGE_TEMPLATE
