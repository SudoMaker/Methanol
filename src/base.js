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

export const htmlFileForRoute = (route) =>
	route.slice(1) + (route.endsWith('/') ? 'index.html' : '.html')

// A canonical URL determines its article filename directly. With a file
// inventory we can also resolve slashless aliases at build time.
export function articleFile(pathname, hasFile) {
	const file = pathname.endsWith('.html') ? pathname : '/' + htmlFileForRoute(pathname)
	if (!hasFile || hasFile(file)) return file
	if (!pathname.endsWith('/') && !pathname.endsWith('.html')) {
		const index = pathname + '/index.html'
		if (hasFile(index)) return index
	}
}

export const normalizeBasePrefix = (value) => {
	if (!value || value === '/' || value === './') return ''
	if (typeof value !== 'string') return ''
	let base = value.trim()
	if (!base || base === '/' || base === './') return ''
	if (base.startsWith('http://') || base.startsWith('https://')) {
		try {
			base = new URL(base).pathname
		} catch {
			return ''
		}
	}
	if (!base.startsWith('/')) return ''
	if (base.endsWith('/')) base = base.slice(0, -1)
	return base
}
