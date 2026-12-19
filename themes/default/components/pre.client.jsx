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

import { onDispose, signal } from 'refui'

export default function (props, ...children) {
	// Read remark-rehype's parsed language from the preserved code element.
	const label = Array.from(children[0]?.classList || []).find((name) => name.startsWith('language-'))
	const el = signal()
	const status = signal('Copy')
	let reset
	onDispose(() => clearTimeout(reset))

	const copy = async () => {
		try {
			await navigator.clipboard.writeText(el.value.textContent)
			status.value = 'Copied'
		} catch (err) {
			console.error('Failed to copy: ', err)
			status.value = 'Copy failed'
		}
		clearTimeout(reset)
		reset = setTimeout(() => { status.value = 'Copy' }, 2000)
	}

	return (
		<div class="code-block-container">
			<div class="code-toolbar">
				<span>{label?.slice('language-'.length) || 'Text'}</span>
				<button class="copy-btn" on:click={copy} attr:aria-label="Copy code">
					<svg attr:viewBox="0 0 24 24">
						<rect attr:x="9" attr:y="9" attr:width="12" attr:height="12" attr:rx="2" />
						<path attr:d="M5 15a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2" />
					</svg>
					<span attr:aria-live="polite">{status}</span>
				</button>
			</div>
			<pre {...props} $ref={el}>{...children}</pre>
		</div>
	)
}
