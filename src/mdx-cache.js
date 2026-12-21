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

import { createHash } from 'crypto'
import { existsSync, readFileSync } from 'fs'
import { mkdir, readFile, writeFile } from 'fs/promises'
import { dirname, resolve } from 'path'
import { fileURLToPath } from 'url'
import { state } from './state.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const CACHE_FORMAT = 2
const memoryCache = new Map()

const hash = (value) => createHash('sha256').update(value).digest('hex')

const compilerRevision = (() => {
	const paths = [
		resolve(__dirname, 'mdx.js'),
		resolve(__dirname, 'mdx-compiler.js'),
		resolve(__dirname, 'rehype-plugins/link-resolve.js'),
		resolve(__dirname, 'rehype-plugins/methanol-ctx.js'),
		resolve(__dirname, '../package.json')
	]
	const digest = createHash('sha256')
	for (const path of paths) {
		try {
			digest.update(readFileSync(path))
		} catch {
			return 'unknown'
		}
	}
	return digest.digest('hex')
})()

const canPersist = () =>
	state.PAGES_DIR &&
	state.USER_MDX_CONFIG == null &&
	state.USER_THEME?.mdx == null &&
	state.STARRY_NIGHT_OPTIONS == null

const createCacheRecord = ({ content, path, frontmatter, markdown }) => {
	const development = state.CURRENT_MODE !== 'production'
	const key = hash(
		JSON.stringify({
			format: CACHE_FORMAT,
			compilerRevision,
			development,
			path: resolve(path),
			content,
			frontmatter,
			markdown: Boolean(markdown),
			gfm: state.GFM_ENABLED,
			starryNight: state.STARRY_NIGHT_ENABLED,
			roots: [state.PAGES_DIR, state.THEME_PAGES_DIR]
		})
	)
	const name = hash(`${development ? 'development' : 'production'}\0${resolve(path)}`).slice(0, 32)
	const cachePath = resolve(state.PAGES_DIR, '.methanol/cache/mdx', `${name}.json`)
	return { key, cachePath, development }
}

export const readCompiledMdxCache = async (input) => {
	const record = createCacheRecord(input)
	let stored = memoryCache.get(record.cachePath)
	if (!stored && canPersist()) {
		try {
			stored = JSON.parse(await readFile(record.cachePath, 'utf8'))
		} catch {
			// A missing or incomplete cache entry is a miss.
		}
	}
	if (stored?.key !== record.key || typeof stored.code !== 'string') return { record }
	if (!stored.links?.every(([target, present]) => existsSync(target) === present)) return { record }
	memoryCache.set(record.cachePath, stored)
	return { record, result: stored }
}

export const writeCompiledMdxCache = async (record, result) => {
	const stored = { key: record.key, ...result }
	memoryCache.set(record.cachePath, stored)
	if (!canPersist()) return
	try {
		await mkdir(dirname(record.cachePath), { recursive: true })
		await writeFile(record.cachePath, JSON.stringify(stored))
	} catch {
		// Cache failures must never fail a build.
	}
}
