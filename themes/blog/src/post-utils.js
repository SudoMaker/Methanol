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

export const filterBlogPosts = (pages, navLinks = []) => {
	const excluded = new Set(navLinks.map((link) => link.href))
	const filtered = pages.filter((page) =>
		!page.hidden && !page.hiddenByParents && !excluded.has(page.routeHref) &&
		!['/', '/404', '/offline'].includes(page.routePath) && !page.routePath.startsWith('/.methanol')
	)
	filtered.sort((a, b) => {
		const dateA = new Date(a.frontmatter?.date || a.stats?.createdAt || 0)
		const dateB = new Date(b.frontmatter?.date || b.stats?.createdAt || 0)
		return dateB - dateA
	})
	return filtered
}

export const getCollection = (page) => page.collection || page.dir?.split('/')[0] || null

export const collectCategories = (posts = []) =>
	Array.from(
		new Set(
			posts.flatMap((page) => {
				const c = page.frontmatter?.categories
				return Array.isArray(c) ? c : c ? [c] : []
			})
		)
	).sort()

export const collectCollectionTitles = (posts = [], pagesByRoute = new Map()) => {
	const collectionTitles = Object.create(null)
	for (const collection of new Set(posts.map(getCollection).filter(Boolean))) {
		const routePath = `/${collection}/`
		const entry = pagesByRoute?.get?.(routePath) || pagesByRoute?.get?.(`/${collection}`) || null
		collectionTitles[collection] = entry?.title || collection
	}
	return collectionTitles
}
