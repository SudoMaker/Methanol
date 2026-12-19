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

import { gzipSync } from 'node:zlib'
import { Parser } from 'htmlparser2'
import { hashMd5 } from '../files.js'

// Split the final, asset-rewritten markup using parser offsets. Interleaving
// the layout chunks and parts reconstructs the compact document byte for byte,
// including hydration comments, whitespace and escaped text.
export function createPagePayload(html, compact, fragments) {
	const shell = []
	let parts = []
	let cursor = 0
	let depth = 0
	let persistent = 0
	let part
	let marker
	let valid = true
	const parser = new Parser({
		onopentag(name, attrs) {
			depth++
			if (name === 'head' || 'data-methanol-outlet' in attrs) {
				// The head must be first, with disjoint outlets and kept nodes.
				if (part || persistent || (name === 'head') !== (parts.length === 0)) valid = false
				part = { depth, name, start: parser.startIndex }
			}
			if ('data-methanol-persist' in attrs) {
				if (part || persistent) valid = false
				persistent = depth
			}
			if (name === 'meta' && attrs.name === 'methanol-navigation') {
				if (part?.name !== 'head' || marker) valid = false
				marker = parser.startIndex + 1 + name.length
			}
			if (name === 'base') valid = false
			if (name === 'script' && part?.name !== 'head') {
				// A hydrated component must either stay mounted or be replaced.
				if (!('data-rfrm' in attrs) || (!part && !persistent)) valid = false
			}
		},
		onclosetag(name, implied) {
			if (part?.depth === depth) {
				if (implied) valid = false
				shell.push(compact.slice(cursor, part.start))
				cursor = parser.endIndex + 1
				parts.push(compact.slice(part.start, cursor))
				part = null
			}
			if (persistent === depth) persistent = 0
			depth--
		}
	})
	parser.end(compact)

	let layout = null
	if (valid && marker && parts.length > 1 && html.startsWith(compact.slice(0, marker))) {
		shell.push(compact.slice(cursor))
		const chunks = JSON.stringify(shell)
		layout = hashMd5(chunks)
		fragments.set(`assets/navigation/${layout}.json`, chunks)
		// Insert immediately after the tag name in both copies of the head.
		const attr = ` data-layout="${layout}"`
		const offset = marker - shell[0].length
		parts[0] = parts[0].slice(0, offset) + attr + parts[0].slice(offset)
		html = html.slice(0, marker) + attr + html.slice(marker)
	} else {
		parts = [compact]
	}
	return { html, payload: gzipSync(Buffer.from(JSON.stringify({ layout, parts }))) }
}
