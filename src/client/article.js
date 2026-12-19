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

export function decodeArticle(response) {
	// These are compressed build artifacts even on hosts without HTTP compression.
	return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).text()
}

// A different layout (or an offline document request) needs the outer HTML too.
// On the common same-layout path only the head and changing regions are parsed.
export async function expandArticle({ layout, frame, parts }, base, load) {
	if (!layout && !frame) return parts[0]
	const shell = frame ?? JSON.parse(await load(base + 'assets/navigation/' + layout + '.json'))
	if (shell.length !== parts.length + 1) throw new Error('Incompatible layout')
	return parts.map((part, index) => shell[index] + part).join('') + shell.at(-1)
}
