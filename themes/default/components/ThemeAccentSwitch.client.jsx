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

import { signal, $ } from 'refui'
import { readPreference } from '../src/appearance.js'

const ACCENTS = [
	{ id: 'default', label: 'Amber', color: '#ffa000' },
	{ id: 'rose', label: 'Rose', color: '#f43f5e' },
	{ id: 'blue', label: 'Indigo', color: '#818cf8' },
	{ id: 'green', label: 'Teal', color: '#2dd4bf' },
	{ id: 'purple', label: 'Violet', color: '#a78bfa' }
]

export default function () {
	if (!('popover' in HTMLElement.prototype)) return null
	const saved = readPreference('methanol-accent')
	const current = signal(ACCENTS.find(({ id }) => id === saved)?.id || 'default')

	// Some browsers support popovers but predate CSS anchor positioning.
	const positionPopup = (event) => {
		if (event.newState !== 'open' || CSS.supports('position-area: bottom span-left')) return
		const popup = event.currentTarget
		const { bottom, right } = popup.previousElementSibling.getBoundingClientRect()
		popup.style.top = `${bottom}px`
		popup.style.right = `${document.documentElement.clientWidth - right}px`
	}

	const select = (id, event) => {
		const root = document.documentElement
		root.classList.remove(`accent-${current.value}`)
		if (id !== 'default') root.classList.add(`accent-${id}`)
		current.value = id
		try {
			localStorage.setItem('methanol-accent', id)
		} catch {}
		event.currentTarget.closest('[popover]').hidePopover()
	}

	return (
		<div class="theme-switch-container">
			<button class="theme-switch-btn" attr:popovertarget="accent-popup" attr:aria-label="Select accent color" title="Accent color">
				<span class="accent-circle" />
			</button>
			<div class="accent-popup" id="accent-popup" attr:popover="auto" on:beforetoggle={positionPopup}>
				{ACCENTS.map(({ id, label, color }) => (
					<button
						class="accent-option"
						attr:aria-pressed={$(() => String(current.value === id))}
						on:click={(event) => select(id, event)}
					>
						<span style:background-color={color} />
						{label}
					</button>
				))}
			</div>
		</div>
	)
}
