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

import { formatDate } from '../src/date-utils.js'
import { getCollection } from '../src/post-utils.js'

export const PostSummary = ({ post, excerpt, collectionTitles }) => {
	const date = formatDate(post.frontmatter?.date || post.stats?.createdAt)
	const categories = post.frontmatter?.categories
	const collection = getCollection(post)
	const label = collectionTitles
		? collectionTitles[collection] || collection
		: Array.isArray(categories) ? categories.join(', ') : categories

	return (
		<article class="post-item">
			<div class="post-meta">
				{date ? <span class="post-date">{date}</span> : null}
				{label ? <span class="post-categories">{label}</span> : null}
			</div>
			<h2 class="post-item-title">
				<a href={post.routeHref}>{post.title || 'Untitled'}</a>
			</h2>
			{excerpt ? <div class="post-excerpt">{excerpt}</div> : null}
		</article>
	)
}
