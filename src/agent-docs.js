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

import { mkdir, writeFile } from 'node:fs/promises'
import { join, posix } from 'node:path'
import { createProcessor } from '@mdx-js/mdx'
import { fromHtml } from 'hast-util-from-html'
import { toMdast } from 'hast-util-to-mdast'
import remarkGfm from 'remark-gfm'
import { toMarkdown } from 'mdast-util-to-markdown'
import { gfmToMarkdown } from 'mdast-util-gfm'
import { SKIP, visit } from 'unist-util-visit'
import { HTMLRenderer } from './renderer.js'
import { state } from './state.js'
import { mapConcurrent } from './files.js'
import { documentLink } from './doc-links.js'
import { resolveUserMdxConfig } from './config.js'

const href = (site, file) => site.base + file.split('/').map(encodeURIComponent).join('/')
const omitted = page => page.hiddenByFrontmatter || page.frontmatter.draft || page.frontmatter.llms === false

export function selectMarkdownPages({ pagesAll, pagesByRoute, site }) {
	for (const page of pagesAll) {
		if (page.source !== 'user' || omitted(page) || (page.hidden && !page.isRoot)) continue
		// Language roots are normally absent from the sidebar. Only an
		// explicit exclusion on a directory index suppresses its descendants.
		if (page.segments.slice(0, -1).some((_, i) => {
			const parent = pagesByRoute.get('/' + page.segments.slice(0, i + 1).join('/') + '/')
			return parent && omitted(parent)
		})) continue
		page.markdown = href(site, posix.join(page.dir, page.name + '.md'))
		page.llmsIndex = href(site, posix.join(page.dir, 'llms.txt'))
	}
}

const text = value => ({ type: 'text', value: String(value) })
const heading = (depth, value) => ({ type: 'heading', depth, children: [text(value)] })
const formats = new Map()
const extensions = [gfmToMarkdown()]
const fallbackParser = createProcessor({ format: 'md', remarkPlugins: [remarkGfm] })

// Hold host nodes only until Suspense settles. The normal page (or app
// regions) has already been serialized when finish runs, so fallback text
// never becomes browser markup, a hydration prop or a search result.
export function createMarkdownCapture() {
	const nodes = new Map()
	const fallbacks = []
	return {
		record: ({ offset }, ...children) => R => {
			const node = R.ensureElement(children)
			nodes.set(offset, node)
			return node
		},
		MarkdownFallback: ({ content }, ...children) => R => {
			if (typeof content !== 'string') throw new TypeError('MarkdownFallback requires a Markdown string in content')
			const group = R.c(R.Fragment, null, ...children)
			fallbacks.push({ group, content })
			return group
		},
		finish() {
			if (!nodes.size) return
			for (const { group, content } of fallbacks) {
				const host = HTMLRenderer.nodeOps
				host.clearChildren(group)
				host.appendNode(group, HTMLRenderer.c('methanol-fallback', { 'data-markdown': content }))
			}
			const rendered = new Map()
			for (const [offset, node] of nodes) rendered.set(offset, node ? HTMLRenderer.serialize(node) : '')
			return rendered
		}
	}
}

const ignored = new Set(['script', 'style', 'svg', 'template', 'iframe', 'input', 'textarea', 'select', 'button', 'nav'])
const handlers = {
	'methanol-fallback'(_, node) {
		const { children } = fallbackParser.parse(node.properties.dataMarkdown)
		return children.length === 1 && children[0].type === 'paragraph' ? children[0].children : children
	}
}

function componentMarkdown(html, inline) {
	const fragment = fromHtml(html, { fragment: true })
	visit(fragment, (node, index, parent) => {
		if (node.type === 'comment' || (node.type === 'element' && (
			ignored.has(node.tagName) || node.properties.hidden || node.properties.ariaHidden === 'true'
		))) {
			parent.children.splice(index, 1)
			return [SKIP, index]
		}
	})
	const { children } = toMdast(fragment, { handlers, document: !inline })
	if (inline && children.length === 1 && children[0].type === 'paragraph') return children[0].children
	return children
}

// Keep source Markdown (including code fences and tables) outside captured
// components. Never publish executable MDX or unrendered component props.
export async function writeMarkdown(page, context, rendered) {
	const config = await resolveUserMdxConfig()
	const format = !config.format || config.format === 'detect'
		? ((config.mdExtensions ?? ['.md']).includes(posix.extname(page.relativePath)) ? 'md' : 'mdx')
		: config.format
	if (!formats.has(format)) {
		const plugins = state.GFM_ENABLED ? [remarkGfm] : []
		formats.set(format, createProcessor({ ...config, format, remarkPlugins: [...plugins, ...config.remarkPlugins] }))
	}
	const tree = formats.get(format).parse({ value: page.content, path: page.path })
	const strip = node => {
		if (node.type === 'html' || node.type === 'mdxjsEsm' ||
			node.type === 'mdxFlowExpression' || node.type === 'mdxTextExpression') return []
		const jsx = node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement'
		if (jsx && rendered) {
			const html = rendered.get(String(node.position.start.offset))
			if (html != null) return componentMarkdown(html, node.type === 'mdxJsxTextElement').flatMap(strip)
		}
		if (node.children) node.children = node.children.flatMap(strip)
		if (!jsx) return [node]
		if (['script', 'style', 'head', 'Head', 'svg'].includes(node.name)) return []
		if (node.name === 'a' && node.type === 'mdxJsxTextElement') {
			const url = node.attributes.find(attr => attr.name === 'href')?.value
			if (typeof url === 'string') return [{ type: 'link', url, children: node.children }]
		}
		return node.children
	}
	strip(tree)
	visit(tree, ['link', 'definition'], node => {
		if (node.url.startsWith('#')) return
		const link = documentLink(node.url, page, context)
		const target = link?.target || link?.alternative
		if (target) {
			node.url = (target.markdown || target.routeHref) + link.url.search + link.url.hash
		}
	})
	if (!tree.children.some(node => node.type === 'heading' && node.depth === 1)) {
		tree.children.unshift(heading(1, page.title))
		if (page.frontmatter.description) {
			tree.children.splice(1, 0, { type: 'paragraph', children: [text(page.frontmatter.description)] })
		}
	}
	const markdown = toMarkdown(tree, { extensions, fences: true })
	await writeFile(join(context.site.distDir, page.dir, page.name + '.md'), markdown, { flag: 'wx' })
}

export async function writeIndexes({ pagesAll, site }) {
	// Each directory lists only its own articles and its immediate children.
	// This also gives each language an independent entry point.
	const folders = new Map()
	const folder = dir => {
		if (folders.has(dir)) return folders.get(dir)
		const item = { title: dir ? posix.basename(dir) : site.name, pages: [], sections: [],
			url: href(site, posix.join(dir, 'llms.txt')) }
		folders.set(dir, item)
		if (dir) folder(posix.parse(dir).dir).sections.push(item)
		return item
	}
	folder('').description = site.description
	for (const page of pagesAll) {
		if (!page.markdown) continue
		const item = folder(page.dir)
		const description = page.frontmatter.description
		if (page.isIndex) {
			if (page.dir) item.title = page.frontmatter.lang || page.title
			item.description ||= description
			item.weight = page.weight
		}
		item.pages.push({ title: page.title, description, url: page.markdown, weight: page.weight })
	}
	await mapConcurrent([...folders], 16, async ([dir, item]) => {
		const children = [heading(1, item.title)]
		if (item.description) children.push({ type: 'blockquote', children: [
			{ type: 'paragraph', children: [text(item.description)] }
		] })
		for (const [title, links] of [['Pages', item.pages], ['Sections', item.sections]]) {
			if (!links.length) continue
			links.sort((a, b) => (a.weight ?? Infinity) - (b.weight ?? Infinity) || a.url.localeCompare(b.url))
			const entries = links.map(({ title, url, description }) => {
				const label = [{ type: 'link', url, children: [text(title)] }]
				if (description) label.push(text(': ' + description))
				return { type: 'listItem', spread: false, children: [{ type: 'paragraph', children: label }] }
			})
			children.push(heading(2, title), { type: 'list', ordered: false, spread: false, children: entries })
		}
		const output = join(site.distDir, dir)
		await mkdir(output, { recursive: true })
		await writeFile(join(output, 'llms.txt'), toMarkdown({ type: 'root', children }, { bullet: '-' }), { flag: 'wx' })
	})
}
