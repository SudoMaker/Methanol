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

// Delegate to the document so replaced articles and large trees share one timer
// and at most one speculative reader. Navigation owns its own cache reader.
export function watchIntent(prefetch) {
	let timer
	let current

	function cancel() {
		clearTimeout(timer)
		current?.controller.abort()
		current = null
	}

	async function start(anchor) {
		if (!anchor.isConnected) return
		const connection = navigator.connection
		if (connection?.saveData || connection?.effectiveType === 'slow-2g' || connection?.effectiveType === '2g') return
		const controller = new AbortController()
		current = { anchor, controller }
		try {
			await prefetch(anchor, controller.signal)
		} catch {
			// A real visit can retry a failed speculative request.
		} finally {
			if (current?.controller === controller) current = null
		}
	}

	function intent(event) {
		if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
		const anchor = event.target.closest?.('a[href]')
		if (!(anchor instanceof HTMLAnchorElement) || anchor.dataset.prefetch === 'false') return
		if (event.type === 'pointerover') {
			if (event.pointerType === 'touch' || event.buttons || anchor.contains(event.relatedTarget)) return
		} else if (event.type === 'pointerdown') {
			if (!event.isPrimary || event.button !== 0) return
		} else if (!anchor.matches(':focus-visible')) return

		if (current?.anchor === anchor) return
		cancel()
		if (event.type === 'pointerover') timer = setTimeout(() => start(anchor), 85)
		else start(anchor)
	}

	document.addEventListener('pointerover', intent)
	document.addEventListener('pointerout', event => {
		const anchor = event.target.closest?.('a[href]')
		if (anchor && !anchor.contains(event.relatedTarget)) clearTimeout(timer)
	})
	document.addEventListener('pointerdown', intent)
	document.addEventListener('pointercancel', cancel)
	document.addEventListener('focusin', intent)
	return cancel
}
