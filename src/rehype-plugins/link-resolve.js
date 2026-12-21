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

import { existsSync } from 'node:fs'
import { dirname, extname, resolve } from 'node:path'
import { visit } from 'unist-util-visit'
import { state } from '../state.js'
import { containsPath } from '../files.js'
import { splitUrlParts } from '../html/utils.js'

export const linkResolve = () => (tree, file) => {
	const baseDir = file.path ? dirname(file.path) : file.cwd
	const root = [state.PAGES_DIR, state.THEME_PAGES_DIR].find((dir) => containsPath(dir, baseDir))
	if (!root) return

	// Cache the same existence checks that determined each link, including misses.
	const dependencies = new Map()
	file.data.methanolLinks = dependencies
	visit(tree, 'element', (node) => {
		if (node.tagName !== 'a') return
		const href = node.properties?.href
		if (!href || href.startsWith('/') || URL.canParse(href)) return
		const { path, suffix } = splitUrlParts(href)
		const extension = extname(path)
		const type = extension.toLowerCase()
		if (type !== '.md' && type !== '.mdx' && type !== '.html') return
		const stem = path.slice(0, -extension.length)
		const candidates = type === '.html' ? [extension, '.md', '.mdx'] : [extension]
		for (const ext of candidates) {
			const target = resolve(baseDir, stem + ext)
			if (!containsPath(root, target)) continue
			if (!dependencies.has(target)) dependencies.set(target, existsSync(target))
			if (dependencies.get(target)) {
				// Standalone files must reach the host before its app-shell rewrite.
				if (ext.toLowerCase() !== '.html') node.properties.href = stem + suffix
				break
			}
		}
	})
}
