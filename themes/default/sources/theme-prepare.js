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

import { applyTheme, readPreference } from '../src/appearance.js'

const systemTheme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
applyTheme(readPreference('methanol-theme') || systemTheme)
const accent = readPreference('methanol-accent')
if (accent && accent !== 'default') document.documentElement.classList.add('accent-' + accent)

const inPlace = document.querySelector('meta[name="methanol-navigation"]')
if (!inPlace) {
	const prefetched = new Set()
	const canPrefetch = (anchor) => {
		if (!anchor || !anchor.href) return false
		if (anchor.dataset && anchor.dataset.prefetch === 'false') return false
		if (anchor.hasAttribute('download')) return false
		if (anchor.target && anchor.target !== '_self') return false
		const url = new URL(anchor.href, window.location.href)
		if (url.origin !== window.location.origin) return false
		if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
		if (url.pathname === window.location.pathname && url.search === window.location.search) {
			return false
		}
		return true
	}
	const onHover = (event) => {
		const anchor = event.target && event.target.closest ? event.target.closest('a') : null
		if (!canPrefetch(anchor)) return
		const href = anchor.href
		if (prefetched.has(href)) return
		prefetched.add(href)
		const link = document.createElement('link')
		link.rel = 'prefetch'
		link.as = 'document'
		link.href = href
		document.head.appendChild(link)
	}
	document.addEventListener('pointerover', onHover, { capture: true, passive: true })
}

function preparePanels(signal) {
	if (!('popover' in HTMLElement.prototype)) return
	for (const [id, query] of [['site-nav', '(max-width: 50rem)'], ['page-nav', '(max-width: 68rem)']]) {
		const panel = document.getElementById(id)
		if (!panel) continue
		const media = matchMedia(query)
		const sync = () => {
			// Switching to the mobile layout isn't a dismissal.
			panel.classList.remove('can-slide')
			panel.toggleAttribute('popover', media.matches)
		}
		sync()
		media.addEventListener('change', sync, { signal })
		panel.addEventListener('beforetoggle', (event) => {
			if (event.newState === 'open') panel.classList.add('can-slide')
		}, { signal })
		panel.addEventListener('click', (event) => {
			if (panel.matches(':popover-open') && event.target.closest('a')) panel.hidePopover()
		}, { signal })
	}
}

function prepareNavigation(signal) {
	const navigation = document.querySelector('.nav-scroll')
	if (!navigation) return
	const route = document.querySelector('meta[name="methanol-navigation"]')?.dataset.route
	if (route) {
		navigation.querySelector('[aria-current]')?.removeAttribute('aria-current')
		navigation.querySelector(`a[href="${CSS.escape(route)}"]`)?.setAttribute('aria-current', 'page')
	}
	const key = 'methanol-nav:' + navigation.dataset.root
	const groups = navigation.querySelectorAll('details[data-route]')
	const active = navigation.querySelector('[aria-current="page"]')
	let saved
	try {
		saved = JSON.parse(sessionStorage.getItem(key))
	} catch {}

	// Keep a collapsed directory closed when visiting its own index. Only
	// its parents need to open for the selected row to be visible.
	const activeList = active?.closest('ul')
	let reveal = active && active.pathname !== saved?.page
	for (const group of groups) {
		const open = saved?.groups?.[group.dataset.route]
		if (open !== undefined) group.open = open
		if (reveal && group.contains(activeList)) group.open = true
	}

	let top = saved?.top ?? 0
	const restore = () => {
		const height = navigation.clientHeight
		if (!height) return
		if (reveal) {
			const row = active.closest('summary') || active
			const start = row.offsetTop
			const end = start + row.offsetHeight
			// Center direct arrivals. When paging, move only as far as needed.
			if (start < top) top = start
			else if (end > top + height) top = saved ? end - height : start - height / 2
			reveal = false
		}
		navigation.scrollTop = top
	}
	// Restore before the browser captures the incoming view transition.
	// Hidden mobile menus get their first scroll box when opened.
	restore()
	// Animate user toggles only after the saved groups have been laid out.
	navigation.classList.add('is-ready')
	const observer = new ResizeObserver(restore)
	observer.observe(navigation)
	navigation.addEventListener('scroll', () => {
		if (navigation.clientHeight) top = navigation.scrollTop
	}, { passive: true, signal })
	const save = () => {
		const state = {
			page: active?.pathname,
			top: navigation.clientHeight ? navigation.scrollTop : top,
			groups: Object.fromEntries(Array.from(groups, group => [group.dataset.route, group.open]))
		}
		try {
			sessionStorage.setItem(key, JSON.stringify(state))
		} catch {}
	}
	window.addEventListener('pagehide', save, { signal })
	signal?.addEventListener('abort', () => {
		observer.disconnect()
		save()
	}, { once: true })
}

function prepare({ signal } = {}) {
	preparePanels(signal)
	prepareNavigation(signal)
}

if (inPlace) {
	document.addEventListener('methanol:prepare', event => {
		applyTheme(document.documentElement.classList.contains('dark') ? 'dark' : 'light')
		prepare(event.detail)
	})
} else prepare()
