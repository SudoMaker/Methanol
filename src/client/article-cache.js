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

const maxArticles = 32
const maxCodeUnits = 2 * 1024 * 1024

// Store only source strings. Every visit needs fresh DOM and hydration owners.
export function createArticleCache(load) {
	const articles = new Map()
	const pending = new Map()
	let size = 0

	function seed(key, text) {
		if (text.length > maxCodeUnits || articles.has(key)) return
		articles.set(key, text)
		size += text.length
		while (articles.size > maxArticles || size > maxCodeUnits) {
			const oldest = articles.keys().next().value
			size -= articles.get(oldest).length
			articles.delete(oldest)
		}
	}

	async function fill(key, { controller, readers }) {
		try {
			const text = await load(key, controller.signal)
			if (controller.signal.aborted) return
			seed(key, text)
			for (const reader of readers) reader.resolve(text)
		} catch (error) {
			for (const reader of readers) reader.reject(error)
		} finally {
			// The last abort already detached this load. A retry may now own the key.
			if (!controller.signal.aborted) pending.delete(key)
			for (const reader of readers) reader.signal?.removeEventListener('abort', reader.abort)
		}
	}

	function read(key, signal) {
		if (signal?.aborted) return Promise.reject(signal.reason)
		const hit = articles.get(key)
		if (hit !== undefined) {
			articles.delete(key)
			articles.set(key, hit)
			return Promise.resolve(hit)
		}

		let request = pending.get(key)
		if (!request) {
			request = { controller: new AbortController(), readers: new Set() }
			pending.set(key, request)
		}
		return new Promise((resolve, reject) => {
			const reader = { resolve, reject, signal, abort }
			function abort() {
				reject(signal.reason)
				request.readers.delete(reader)
				if (!request.readers.size) {
					pending.delete(key)
					request.controller.abort()
				}
			}
			request.readers.add(reader)
			signal?.addEventListener('abort', abort, { once: true })
			if (request.readers.size === 1) fill(key, request)
		})
	}

	read.seed = seed
	return read
}
