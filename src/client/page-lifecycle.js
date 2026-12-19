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

export function createPageLifecycle(hydrate, pageScripts) {
	const owners = new Map()
	let page
	let managed = true

	const mount = async () => {
		const controller = new AbortController()
		page = controller
		const { signal } = controller
		const context = { url: new URL(location.href), signal }
		const script = document.querySelector('meta[name="methanol-page"]')?.content
		managed = !script
		document.dispatchEvent(new CustomEvent('methanol:prepare', { detail: context }))

		const components = Array.from(document.querySelectorAll('script[data-rfrm]'), target => {
			const region = target.closest('[data-methanol-persist]') || document.body
			if (!owners.has(region)) owners.set(region, [])
			return hydrate(...JSON.parse(target.textContent), target, owners.get(region))
		})
		await Promise.all(components)
		if (!script || signal.aborted) return
		const hooks = await pageScripts[script]()
		if (signal.aborted) return
		// Older sidecars with only module-level effects need document teardown.
		managed = typeof hooks.prepare === 'function' || typeof hooks.cleanup === 'function'
		if (hooks.cleanup) signal.addEventListener('abort', () => hooks.cleanup(context), { once: true })
		const dispose = await hooks.prepare?.(context)
		if (typeof dispose === 'function') {
			if (signal.aborted) dispose()
			else signal.addEventListener('abort', () => dispose(), { once: true })
		}
	}

	const unmount = (retained = new Set()) => {
		document.dispatchEvent(new Event('methanol:cleanup'))
		page?.abort()
		for (const [region, disposers] of owners) {
			if (retained.has(region)) continue
			owners.delete(region)
			for (const dispose of disposers) dispose()
		}
	}

	return { mount, unmount, get managed() { return managed } }
}
