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

import * as JSXFactory from 'refui/jsx-runtime'
import * as JSXDevFactory from 'refui/jsx-dev-runtime'
import { pathToFileURL } from 'node:url'
import { visit } from 'unist-util-visit'
import { compile, run } from '@mdx-js/mdx'
import rehypeSlug from 'rehype-slug'
import extractToc from '@stefanprobst/rehype-extract-toc'
import withTocExport from '@stefanprobst/rehype-extract-toc/mdx'
import remarkGfm from 'remark-gfm'
import { linkResolve } from './rehype-plugins/link-resolve.js'
import { methanolCtx } from './rehype-plugins/methanol-ctx.js'
import { state } from './state.js'
import { resolveUserMdxConfig, resolveStarryNightConfig } from './config.js'
import { HTMLRenderer } from './renderer.js'
import { readCompiledMdxCache, writeCompiledMdxCache } from './mdx-cache.js'

// Starry Night eagerly initializes every registered grammar. Use its common
// set plus MDX and TSX for typical docs. An unfamiliar flag gets the full
// registry so the library still handles filename aliases and embedded scopes.
let highlighters
const createHighlighters = async () => {
	const [{ default: highlight }, { common, all }, { default: mdx }, { default: tsx }] = await Promise.all([
		import('rehype-starry-night'),
		import('@wooorm/starry-night'),
		import('@wooorm/starry-night/source.mdx'),
		import('@wooorm/starry-night/source.tsx')
	])
	const grammars = [...common, mdx, tsx]
	const flags = new Set(grammars.flatMap(grammar => [...grammar.names, ...grammar.extensions]))
	let standard
	let full
	return (languages, options) => {
		if (options) return highlight({ grammars: all, ...options })
		if (state.STARRY_NIGHT_OPTIONS?.grammars || languages.every(lang => flags.has(lang) || flags.has('.' + lang))) {
			return standard ??= highlight({ grammars, ...state.STARRY_NIGHT_OPTIONS })
		}
		return full ??= highlight({ grammars: all, ...state.STARRY_NIGHT_OPTIONS })
	}
}

const highlightCode = (options) => async (tree, file) => {
	const languages = []
	visit(tree, 'element', node => {
		if (node.tagName !== 'code') return
		const classes = node.properties.className
		if (!Array.isArray(classes)) return
		const flag = classes.find(name => typeof name === 'string' && name.startsWith('language-'))
		if (flag) languages.push(flag.slice('language-'.length))
	})
	if (!languages.length) return
	const select = await (highlighters ??= createHighlighters())
	return select(languages, options)(tree, file)
}

export const compileMdxSource = async (page, inspect) => {
	const { content, path, frontmatter } = page
	const cache = inspect ? null : await readCompiledMdxCache(page)
	if (cache?.result) return cache.result

	const config = await resolveUserMdxConfig()
	const remarkPlugins = state.GFM_ENABLED ? [remarkGfm] : []
	const rehypePlugins = [rehypeSlug, extractToc, [withTocExport, { name: 'toc' }], ...config.rehypePlugins]
	const highlighting = frontmatter.starryNight == null
		? { enabled: state.STARRY_NIGHT_ENABLED }
		: resolveStarryNightConfig(frontmatter.starryNight)
	if (inspect) rehypePlugins.push(() => inspect)
	else if (highlighting.enabled) rehypePlugins.push([highlightCode, highlighting.options])
	rehypePlugins.push(linkResolve, [methanolCtx, { markdown: page.markdown }])
	const options = {
		outputFormat: 'function-body',
		jsxRuntime: 'automatic',
		jsxImportSource: 'refui',
		development: state.CURRENT_MODE !== 'production',
		elementAttributeNameCase: 'html',
		...config,
		remarkPlugins: [...remarkPlugins, ...config.remarkPlugins],
		rehypePlugins
	}
	const file = await compile({ value: content, path }, options)
	if (inspect) return
	const compiled = {
		code: String(file),
		development: Boolean(options.development),
		links: Array.from(file.data.methanolLinks || [])
	}
	await writeCompiledMdxCache(cache.record, compiled)
	return compiled
}

export const evaluatePage = async (page, ctx) => {
	const { code, development } = await compileMdxSource(page)
	return run(code, {
		...(development ? JSXDevFactory : JSXFactory),
		baseUrl: pathToFileURL(page.path).href,
		ctx,
		rawHTML: HTMLRenderer.rawHTML
	})
}
