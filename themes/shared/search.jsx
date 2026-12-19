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

import { signal, For, If, onDispose } from 'refui'

const PAGE_SIZE = 10
let pagefind
let language

async function initPagefind(options, previous) {
	const { loadPagefind } = await import('methanol:pagefind-loader')
	const engine = await loadPagefind()
	if (!engine) throw new Error('Pagefind index unavailable')
	// The Pagefind module survives a language switch in the same document.
	if (previous) {
		await previous.catch(() => {})
		await engine.destroy()
	}
	await engine.options?.({ excerptLength: 30, ...options })
	await engine.init?.()
	return engine
}

export default function ({ options, placeholder = 'Search documentation' }) {
	const dialog = signal()
	const input = signal()
	const list = signal()
	const results = signal([])
	const status = signal('')
	const hasMore = signal(false)
	const shortcut = /Mac|iPhone|iPad|iPod/.test(navigator.platform) ? '⌘K' : 'Ctrl+K'
	let timer
	let current

	const reset = () => {
		clearTimeout(timer)
		current = null
		results.value = []
		hasMore.value = false
		status.value = ''
	}

	const loadResults = async (request) => {
		hasMore.value = false
		try {
			if (!request.handles) {
				if (language !== document.documentElement.lang) {
					language = document.documentElement.lang
					pagefind = initPagefind(options, pagefind)
				}
				const engine = await pagefind
				if (current !== request) return
				const response = await engine.search(request.query)
				if (current !== request) return
				request.handles = response.results
			}
			const start = results.value.length
			const slice = request.handles.slice(start, start + PAGE_SIZE)
			const data = await Promise.all(slice.map((result) => result.data()))
			if (current !== request) return
			results.value = results.value.concat(data)
			hasMore.value = results.value.length < request.handles.length
			status.value = results.value.length ? '' : 'No results found. Try another search.'
		} catch (error) {
			if (current !== request) return
			console.error('Search error:', error)
			status.value = 'Search is unavailable. Refresh the page and try again.'
		}
	}

	const search = () => {
		reset()
		const query = input.value.value.trim()
		if (!query) return
		status.value = 'Searching…'
		current = { query }
		timer = setTimeout(() => loadResults(current), 180)
	}
	const more = () => {
		if (hasMore.value) loadResults(current)
	}

	const open = () => {
		dialog.value.showModal()
		input.value.focus()
	}
	const close = () => {
		reset()
		input.value.value = ''
		dialog.value.close()
	}
	const shortcutHandler = (event) => {
		if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
			event.preventDefault()
			if (dialog.value.open) close()
			else open()
		}
	}
	window.addEventListener('keydown', shortcutHandler)
	document.addEventListener('methanol:cleanup', close)
	onDispose(() => {
		clearTimeout(timer)
		current = null
		window.removeEventListener('keydown', shortcutHandler)
		document.removeEventListener('methanol:cleanup', close)
	})

	const navigate = (event) => {
		if (event.isComposing) return
		if (event.key === 'Enter' && event.target === input.value) {
			list.value.querySelector('a')?.click()
			return
		}
		if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
		event.preventDefault()
		const items = [input.value, ...list.value.querySelectorAll('a, button')]
		const index = items.indexOf(event.target)
		const next = event.key === 'ArrowDown' ? index + 1 : index - 1
		items.at(next % items.length).focus()
	}

	return (
		<div class="search">
			<button class="search-box" type="button" on:click={open} attr:aria-label="Open search">
				<svg attr:width="16" attr:height="16" attr:viewBox="0 0 24 24" attr:fill="none" attr:stroke="currentColor" attr:stroke-width="2">
					<circle attr:cx="11" attr:cy="11" attr:r="8" />
					<path attr:d="m21 21-4.3-4.3" />
				</svg>
				<span>Search</span>
				<kbd>{shortcut}</kbd>
			</button>
			<dialog
				class="search-dialog"
				$ref={dialog}
				attr:aria-label={placeholder}
				on:keydown={navigate}
				on:cancel={close}
				on:click={(event) => { if (event.target === dialog.value) close() }}
			>
				<div class="search-field">
					<input $ref={input} placeholder={placeholder} attr:aria-label={placeholder} on:input={search} attr:autocomplete="off" />
					<button on:click={close} attr:aria-label="Close search">Esc</button>
				</div>
				<div class="search-results" $ref={list} on:scroll={({ currentTarget: el }) => {
					if (el.scrollHeight - el.scrollTop - el.clientHeight < 24) more()
				}}>
					<For entries={results}>
						{({ item }) => (
							<a href={item.url} on:click={close}>
								<strong>{item.meta?.title || item.title || item.url}</strong>
								<span innerHTML={item.excerpt || ''} />
							</a>
						)}
					</For>
					<div role="status">{status}</div>
					<If condition={hasMore}>{() => <button on:click={more}>More results</button>}</If>
				</div>
			</dialog>
		</div>
	)
}
