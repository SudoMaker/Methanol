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

import { isAbsolute, relative, sep } from 'node:path'
import { createHash } from 'node:crypto'

export const containsPath = (parent, child) => {
	if (!parent || !child) return false
	const path = relative(parent, child)
	return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)
}

export const hashMd5 = (value) =>
	createHash('md5').update(value).digest('hex')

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
