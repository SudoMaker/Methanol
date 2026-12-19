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

import { $, For, If, onCondition, onDispose, signal } from 'refui'
import pages from 'methanol:pages'
import { collectCategories, collectCollectionTitles, filterBlogPosts, getCollection } from '../src/post-utils.js'
import { PostSummary } from './_PostSummary.jsx'

export function Archive({ filter, categories, collectionTitles, navLinks, initialCount = 10 }) {
	const posts = filterBlogPosts(pages, navLinks)
	const visibleCount = signal(initialCount)
	const selected = signal('')
	const active = onCondition(selected)
	let choices
	if (filter) {
		if (filter === 'collection') {
			collectionTitles ??= collectCollectionTitles(posts)
			choices = Object.keys(collectionTitles).sort()
		} else {
			choices = categories ?? collectCategories(posts)
		}
		const restore = () => {
			selected.value = new URLSearchParams(location.search).get(filter) || ''
			visibleCount.value = initialCount
		}
		restore()
		window.addEventListener('popstate', restore)
		onDispose(() => window.removeEventListener('popstate', restore))
	}

	const select = (value) => {
		if (value === selected.value) return
		const url = new URL(location.href)
		if (value) url.searchParams.set(filter, value)
		else url.searchParams.delete(filter)
		history.pushState({}, '', url)
		selected.value = value
		visibleCount.value = initialCount
	}

	const filtered = $(() => {
		const value = selected.value
		if (!value) return posts
		if (filter === 'collection') return posts.filter((post) => getCollection(post) === value)
		return posts.filter((post) => {
			const tags = post.frontmatter?.categories
			return Array.isArray(tags) ? tags.includes(value) : tags === value
		})
	})
	const visible = $(() => filtered.value.slice(0, visibleCount.value))

	return (
		<div class={filter ? 'category-view' : 'post-list-container'}>
			{filter ? (
				<div class="category-list">
					{['', ...choices].map((value) => {
						const chosen = active(value)
						return (
							<button class="category-tag" class:active={chosen}
								attr:aria-pressed={chosen.choose('true', 'false')} on:click={() => select(value)}>
								{value ? collectionTitles?.[value] || value : 'All'}
							</button>
						)
					})}
				</div>
			) : null}
			<div class="post-list">
				<For entries={visible}>
					{({ item }) => <PostSummary post={item} excerpt={item.excerpt} collectionTitles={collectionTitles} />}
				</For>
			</div>
			<If condition={$(() => !filtered.value.length)}>
				{() => <p>No posts found.</p>}
			</If>
			<If condition={$(() => filtered.value.length > visibleCount.value)}>
				{() => (
					<div class="pagination-container">
						<button class="load-more-btn" on:click={() => { visibleCount.value += initialCount }}>
							Load more
						</button>
					</div>
				)}
			</If>
		</div>
	)
}
