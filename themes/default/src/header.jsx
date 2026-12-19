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

export const Header = ({ ctx, siteName, logo, home, components, hasToc }) => {
	const { ThemeSearchBox, ThemeColorSwitch, ThemeAccentSwitch } = components
	const { pagefind } = ctx.site

	return (
		<header class="site-header" data-methanol-persist={ctx.site.navigation === 'static' ? null : JSON.stringify([home, logo, hasToc])}>
			<div class="toolbar">
				<button class="menu-toggle" popovertarget="site-nav" aria-label="Documentation menu">
					<svg viewBox="0 0 24 24"><path d="M3 6h18M3 12h18M3 18h18" /></svg>
				</button>
				<a class="logo" href={home}>
					{logo ? <img src={logo} alt="" fetchpriority="high" /> : null}
					<span>{siteName}</span>
				</a>
				{pagefind?.enabled ? <ThemeSearchBox options={pagefind.options} /> : null}
				<div class="tools">
					<ThemeColorSwitch />
					<ThemeAccentSwitch />
					{hasToc ? (
						<button class="toc-toggle" popovertarget="page-nav" aria-label="On this page">
							<svg viewBox="0 0 24 24"><path d="M8 6h13M8 12h13M8 18h13M3 6h.1M3 12h.1M3 18h.1" /></svg>
						</button>
					) : null}
				</div>
			</div>
		</header>
	)
}

export const SidebarTools = ({ ctx }) => {
	const { feed } = ctx.site
	if (!ctx.languages?.length && !feed?.enabled) return null
	const language = ctx.language?.href || ctx.language?.routeHref
	const feedLabel = feed?.atom ? 'Atom' : 'RSS'

	return (
		<div class="sidebar-tools">
			{ctx.languages?.length ? (
				<label class="language">
					<svg viewBox="0 0 24 24">
						<circle cx="12" cy="12" r="10" />
						<path d="M2 12h20M12 2q-8 10 0 20q8-10 0-20Z" />
					</svg>
					<select aria-label="Select language" onchange="location.href=this.value">
						{ctx.languages.map((lang) => {
							const href = lang.href || lang.routeHref
							return <option value={href} selected={href === language ? true : null}>{lang.label}</option>
						})}
					</select>
				</label>
			) : null}
			{feed?.enabled ? (
				<a href={feed.href} aria-label={feedLabel} title={feedLabel}>
					<svg viewBox="0 0 24 24">
						<path d="M4 11a9 9 0 0 1 9 9M4 4a16 16 0 0 1 16 16" />
						<circle cx="5" cy="19" r="1" />
					</svg>
				</a>
			) : null}
		</div>
	)
}
