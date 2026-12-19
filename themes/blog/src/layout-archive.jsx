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

import { extractExcerpt } from 'methanol'
import { filterBlogPosts, collectCategories, collectCollectionTitles } from './post-utils.js'
import { PostSummary } from '../components/_PostSummary.jsx'

export const LayoutArchive = ({ PageContent, ctx, navLinks, components }) => {
	const { page, pagesByRoute } = ctx
	const posts = filterBlogPosts(ctx.pages, navLinks)
	const home = page.routePath === '/'
	const categories = page.routePath === '/categories'
	const List = home ? components.PostList : categories ? components.CategoryView : components.CollectionView
	const props = { navLinks, initialCount: 10, hasMore: posts.length > 10 }
	if (categories) props.categories = collectCategories(posts)
	if (page.routePath === '/collections') props.collectionTitles = collectCollectionTitles(posts, pagesByRoute)

	const summaries = posts.slice(0, props.initialCount).map((post) => (
		<PostSummary post={post} excerpt={extractExcerpt(post)} collectionTitles={props.collectionTitles} />
	))
	const list = <List {...props}>{...summaries}</List>

	if (home) {
		return (
			<div class="home-container">
				<div class="home-intro"><PageContent /></div>
				<div class="post-list-wrapper">
					{posts.length ? list : <p>To publish your first post, add a Markdown or MDX file to your pages directory.</p>}
				</div>
			</div>
		)
	}
	return (
		<div class="categories-container">
			<header class="post-header"><h1 class="post-title">{page.title}</h1></header>
			<div class="categories-content">
				<PageContent />
				{list}
			</div>
		</div>
	)
}
