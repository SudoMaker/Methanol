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

import { readdir, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { createHash } from 'node:crypto'

export const containsPath = (parent, child) => {
	if (!parent || !child) return false
	const path = relative(parent, child)
	return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)
}

export const hashMd5 = (value) =>
	createHash('md5').update(value).digest('hex')

// Keep the logical path for every alias. Only active ancestors share an
// identity, so two links to the same directory can publish different URLs.
export async function walkFiles(root, { ignore, onDirectory, onFile }) {
	const ancestors = new Set()
	const walk = async (dir, physicalDir, relativeDir) => {
		if (ancestors.has(physicalDir)) return
		ancestors.add(physicalDir)
		if (onDirectory) await onDirectory(relativeDir)
		const entries = await readdir(dir, { withFileTypes: true })
		const directories = []
		for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
			const { name } = entry
			const path = join(dir, name)
			const relativePath = relativeDir ? relativeDir + '/' + name : name
			const file = { name, path, relativePath }
			if (ignore?.(file)) continue
			let info = entry
			let target
			if (entry.isSymbolicLink()) {
				try {
					// Staged public files are usually links. Only directories
					// need a canonical path for cycle detection.
					info = await stat(path)
					if (info.isDirectory()) target = await realpath(path)
				} catch (error) {
					if (error.code === 'ELOOP' || error.code === 'ENOENT') continue
					throw error
				}
			}
			if (info.isDirectory()) directories.push([path, target || join(physicalDir, name), relativePath])
			else if (info.isFile()) await onFile(file)
		}
		for (const child of directories) await walk(...child)
		ancestors.delete(physicalDir)
	}
	await walk(root, await realpath(root), '')
}

export const mapConcurrent = async (items, limit, mapper) => {
	const results = new Array(items.length)
	let cursor = 0
	const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (cursor < items.length) {
			const index = cursor++
			results[index] = await mapper(items[index], index)
		}
	})
	await Promise.all(workers)
	return results
}
