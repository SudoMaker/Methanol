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

import { existsSync } from 'fs'
import { mkdir, writeFile } from 'fs/promises'
import { resolve } from 'path'
import { Parser } from 'htmlparser2'
import { state } from '../state.js'
import { resolveBasePrefix } from '../config.js'
import { escapeAttribute } from 'entities'
import { hashMd5 } from '../files.js'
import {
	splitUrlParts,
	isExternalUrl,
	resolveManifestKey,
	joinBasePrefix,
	stripBasePrefix
} from './utils.js'

let inlineReady = false

const resolveMethanolDir = () => resolve(state.PAGES_DIR, '.methanol')
const isStaticPath = (resolvedPath) => {
	if (!resolvedPath || !state.STATIC_DIR) return false
	if (!resolvedPath.startsWith('/')) return false
	return existsSync(resolve(state.STATIC_DIR, resolvedPath.slice(1)))
}

const ensureInlineDir = async () => {
	if (inlineReady) return
	const inlineDir = resolve(resolveMethanolDir(), 'inline')
	await mkdir(inlineDir, { recursive: true })
	inlineReady = true
}

const applyPatches = (html, patches = []) => {
	if (!patches.length) return html
	const chunks = []
	let cursor = 0
	for (const { start, end, text } of patches.sort((a, b) => a.start - b.start || b.end - a.end)) {
		if (start < cursor) continue
		chunks.push(html.slice(cursor, start), text)
		cursor = end
	}
	chunks.push(html.slice(cursor))
	return chunks.join('')
}

const serializeAttrs = (attrs = {}) => {
	const entries = Object.entries(attrs)
		.filter(([name, value]) => name && value != null)
		.map(([name, value]) => {
			if (value === '') return name
			return `${name}="${escapeAttribute(value)}"`
		})
	return entries.length ? ` ${entries.join(' ')}` : ''
}

const serializeTag = (tag, attrs = {}, { closeTag = false } = {}) => {
	const attrText = serializeAttrs(attrs)
	if (closeTag) {
		return `<${tag}${attrText}></${tag}>`
	}
	return `<${tag}${attrText}>`
}

const rewriteInlineScripts = async (html) => {
	const basePrefix = resolveBasePrefix()
	const inlineDir = resolve(resolveMethanolDir(), 'inline')
	const patches = []
	const inlineScripts = []
	let current = null

	const parser = new Parser(
		{
			onopentag(name, attrs) {
				if (name !== 'script') return
				const type = (attrs?.type || '').toLowerCase()
				const src = attrs?.src
				if (type !== 'module' || src) {
					current = null
					return
				}
				current = {
					attrs,
					start: parser.startIndex,
					end: null,
					content: ''
				}
			},
			ontext(text) {
				if (current) {
					current.content += text
				}
			},
			onclosetag(name) {
				if (name !== 'script' || !current) return
				current.end = parser.endIndex + 1
				inlineScripts.push(current)
				current = null
			}
		},
		{
			decodeEntities: true,
			lowerCaseTags: true,
			lowerCaseAttributeNames: true
		}
	)

	parser.write(html)
	parser.end()

	for (const entry of inlineScripts) {
		const content = entry.content || ''
		const hash = hashMd5(content)
		await ensureInlineDir()
		const filename = `inline-${hash}.js`
		const fsPath = resolve(inlineDir, filename)
		await writeFile(fsPath, content)
		const publicPath = `/.methanol/inline/${filename}`
		const replacement = serializeTag('script', {
			...entry.attrs,
			crossorigin: entry.attrs.crossorigin ?? '',
			src: joinBasePrefix(basePrefix, publicPath)
		}, { closeTag: true })
		patches.push({ start: entry.start, end: entry.end, text: replacement })
	}

	return applyPatches(html, patches)
}

const parseSrcset = (value = '') =>
	value
		.split(',')
		.map((entry) => entry.trim())
		.filter(Boolean)
		.map((entry) => {
			const [url, ...rest] = entry.split(/\s+/)
			return { url, descriptor: rest.join(' ') }
		})

const buildRewritePlan = (html, routePath, appRegion) => {
	const basePrefix = resolveBasePrefix()
	const scripts = new Set()
	const styles = new Set()
	const assets = new Set()
	let pageScript
	let fragment
	let depth = 0
	const plan = {
		headEndOffset: null,
		scripts: [],
		styles: [],
		icons: [],
		media: []
	}
	const addAsset = (rawValue) => {
		if (!rawValue || isExternalUrl(rawValue)) return
		const resolved = resolveManifestKey(rawValue, basePrefix, routePath)
		const resolvedPath = resolved?.resolvedPath
		if (!resolvedPath || resolvedPath === '/') return
		if (isStaticPath(resolvedPath)) return
		assets.add(resolvedPath)
	}

	const scriptStack = []
	const parser = new Parser(
		{
			onopentag(name, attrs) {
				const tag = name?.toLowerCase?.() || name
				const start = parser.startIndex
				const end = parser.endIndex + 1
				depth++
				if (appRegion && tag === 'base') throw new Error('App layouts use one site base. Use withBase() for links.')
				if (tag === 'meta' && attrs.name === 'methanol-navigation') plan.navigation = attrs.content
				if (tag === 'meta' && attrs.name === 'methanol-page') pageScript = attrs.content
				if (attrs['data-methanol-fragment'] && !fragment) fragment = { depth, start: end }

				if (tag === 'script') {
					const type = (attrs?.type || '').toLowerCase()
					const src = attrs?.src
					const resolved = type === 'module' && src
						? resolveManifestKey(src, basePrefix, routePath)
						: null
					if (appRegion && !('data-rfrm' in attrs) &&
						(appRegion !== 'head' || !resolved?.resolvedPath || isStaticPath(resolved.resolvedPath))) {
						throw new Error('App themes require bundled modules in the head. Use a page script for route-specific code.')
					}
					const entry = {
						tag,
						attrs: { ...(attrs || {}) },
						src,
						start,
						end,
						resolvedPath: resolved?.resolvedPath,
						manifestKey: resolved?.key
					}
					scriptStack.push(entry)
					if (entry.resolvedPath && !isStaticPath(entry.resolvedPath)) {
						scripts.add(entry.resolvedPath)
					}
					return
				}

				if (tag === 'link') {
					const rel = (attrs?.rel || '').toLowerCase()
					const href = attrs?.href
					if (rel.includes('stylesheet')) {
						const resolved = href ? resolveManifestKey(href, basePrefix, routePath) : null
						if (resolved?.resolvedPath) {
							if (!isStaticPath(resolved.resolvedPath)) styles.add(resolved.resolvedPath)
							plan.styles.push({
								tag,
								attrs: { ...(attrs || {}) },
								href,
								start,
								end,
								resolvedPath: resolved.resolvedPath,
								manifestKey: resolved.key
							})
						}
						return
					}
					if (rel.includes('icon') || rel.includes('apple-touch-icon')) {
						if (href) {
							addAsset(href)
							plan.icons.push({
								tag,
								attrs: { ...(attrs || {}) },
								href,
								start,
								end
							})
						}
					}
					return
				}

				if (tag === 'img' || tag === 'source' || tag === 'video' || tag === 'audio') {
					const entry = {
						tag,
						attrs: { ...(attrs || {}) },
						start,
						end
					}
					const src = attrs?.src
					if (src) addAsset(src)
					const poster = attrs?.poster
					if (poster) addAsset(poster)
					const srcset = attrs?.srcset
					if (srcset) {
						entry.candidates = parseSrcset(srcset)
						for (const item of entry.candidates) {
							addAsset(item.url)
						}
					}
					if (src || poster || srcset) {
						plan.media.push(entry)
					}
				}
			},
			onclosetag(name, implied) {
				if (fragment && fragment.depth === depth) {
					plan.fragments ??= []
					plan.fragments.push({ start: fragment.start, end: parser.startIndex, text: '' })
					fragment = null
				}
				depth--
				if (name === 'head' && !implied) plan.headEndOffset = parser.startIndex
				const tag = name?.toLowerCase?.() || name
				if (tag !== 'script') return
				const entry = scriptStack.pop()
				if (!entry || !entry.resolvedPath) return
				entry.end = parser.endIndex + 1
				plan.scripts.push(entry)
			}
		},
		{
			decodeEntities: true,
			lowerCaseTags: true,
			lowerCaseAttributeNames: true
		}
	)

	parser.write(html)
	parser.end()

	return {
		// Detach parser substrings so a small rewrite plan cannot retain the
		// entire source HTML while the bundler runs.
		plan: structuredClone(plan),
		scan: {
			pageScript,
			scripts: Array.from(scripts),
			styles: Array.from(styles),
			assets: Array.from(assets)
		}
	}
}

export const scanRenderedHtml = async (html, routePath, { rewriteInline = true, appRegion } = {}) => {
	if (rewriteInline) html = await rewriteInlineScripts(html)
	return { html, ...buildRewritePlan(html, routePath, appRegion) }
}

const resolveManifestEntry = (manifest, key) => {
	if (!manifest || !key) return null
	if (manifest[key]) return manifest[key]
	if (manifest[`/${key}`]) return manifest[`/${key}`]
	return null
}

export const createRewriteResources = (manifest, { entryModules, commonScripts, commonScriptEntry }) => {
	const scriptMap = new Map()
	const styleMap = new Map()
	for (const module of entryModules) {
		if (!module?.publicPath || !module?.manifestKey) continue
		const manifestEntry = resolveManifestEntry(manifest, module.manifestKey)
		if (!manifestEntry?.file) continue
		if (module.kind === 'script') {
			scriptMap.set(module.publicPath, {
				file: manifestEntry.file,
				js: manifestEntry.js || null,
				css: manifestEntry.css || null
			})
		}
		if (module.kind === 'style') {
			const cssFile = manifestEntry.css?.[0] || (manifestEntry.file.endsWith('.css') ? manifestEntry.file : null)
			if (cssFile) {
				styleMap.set(module.publicPath, { file: cssFile, css: manifestEntry.css || null })
			}
		}
	}
	return {
		manifest,
		basePrefix: resolveBasePrefix(),
		scriptMap,
		styleMap,
		commonScripts: new Set(commonScripts),
		commonEntry: resolveManifestEntry(manifest, commonScriptEntry?.manifestKey)
	}
}

export const rewriteHtmlContent = (html, plan, routePath, resources, compact = false) => {
	const { manifest, basePrefix, scriptMap, styleMap, commonScripts, commonEntry } = resources
	const holes = compact && plan.fragments ? [...plan.fragments] : []
	const cssFiles = new Set()
	const linkedHrefs = new Set()
	const linkedScripts = new Set()
	let commonInserted = false

	const addHole = (start, end, text) => {
		if (typeof start !== 'number' || typeof end !== 'number') return
		holes.push({ start, end, text })
	}

	const replaceTag = (entry, tag, attrs, { closeTag = false } = {}) => {
		if (!entry || typeof entry.start !== 'number' || typeof entry.end !== 'number') return
		addHole(entry.start, entry.end, serializeTag(tag, attrs, { closeTag }))
	}
	const replaceScriptEntry = (entry, attrs, manifestEntry, suffix = '') => {
		const files = Array.isArray(manifestEntry?.js) && manifestEntry.js.length
			? manifestEntry.js
			: manifestEntry?.file
				? [manifestEntry.file]
				: []
		const tags = []
		for (const file of files) {
			if (!file || linkedScripts.has(file)) continue
			linkedScripts.add(file)
			tags.push(serializeTag('script', {
				...attrs,
				src: joinBasePrefix(basePrefix, file) + suffix
			}, { closeTag: true }))
		}
		if (tags.length) {
			addHole(entry.start, entry.end, tags.join(''))
		} else {
			addHole(entry.start, entry.end, '')
		}
	}

	const resolveAssetValue = (rawValue) => {
		const { path, suffix } = splitUrlParts(rawValue)
		const resolved = resolveManifestKey(rawValue, basePrefix, routePath)
		if (!resolved?.resolvedPath) return null
		const manifestEntry = resolveManifestEntry(manifest, resolved.key)
		if (manifestEntry?.file) {
			return joinBasePrefix(basePrefix, manifestEntry.file) + suffix
		}
		if (!path?.startsWith('/') || !basePrefix || basePrefix === '/') return null
		if (stripBasePrefix(path, basePrefix) !== path) return null
		return joinBasePrefix(basePrefix, path) + suffix
	}

	for (const entry of plan.scripts || []) {
		const { src, resolvedPath: publicPath } = entry
		const attrs = { ...(entry.attrs || {}) }
		if (!attrs.crossorigin) {
			attrs.crossorigin = ''
		}
		if (commonScripts.has(publicPath)) {
			if (!commonEntry?.file) {
				continue
			}
			if (!commonInserted) {
				replaceScriptEntry(entry, attrs, commonEntry, splitUrlParts(src).suffix)
				commonInserted = true
				if (Array.isArray(commonEntry.css)) {
					for (const css of commonEntry.css) {
						cssFiles.add(css)
					}
				}
			} else {
				addHole(entry.start, entry.end, '')
			}
			continue
		}
		const entryInfo = scriptMap.get(publicPath)
		if (!entryInfo?.file) {
			const updated = resolveAssetValue(src)
			if (updated) replaceTag(entry, 'script', { ...entry.attrs, src: updated }, { closeTag: true })
			continue
		}
		replaceScriptEntry(entry, attrs, entryInfo, splitUrlParts(src).suffix)
		if (Array.isArray(entryInfo.css)) {
			for (const css of entryInfo.css) {
				cssFiles.add(css)
			}
		}
	}

	for (const entry of plan.styles || []) {
		const { href, attrs, resolvedPath, manifestKey } = entry
		const entryInfo = styleMap.get(resolvedPath) || resolveManifestEntry(manifest, manifestKey)
		const file = entryInfo?.css?.[0] || entryInfo?.file
		const newHref = file
			? joinBasePrefix(basePrefix, file) + splitUrlParts(href).suffix
			: resolveAssetValue(href)
		if (newHref) replaceTag(entry, 'link', { ...attrs, href: newHref })
		linkedHrefs.add(newHref || href)
		for (const css of entryInfo?.css || []) cssFiles.add(css)
	}

	for (const entry of plan.icons || []) {
		const href = entry?.href || entry?.attrs?.href
		if (!href) continue
		const updated = resolveAssetValue(href)
		if (!updated) continue
		const attrs = { ...(entry.attrs || {}) }
		attrs.href = updated
		replaceTag(entry, 'link', attrs)
	}

	for (const entry of plan.media || []) {
		if (!entry?.attrs) continue
		const attrs = { ...(entry.attrs || {}) }
		let touched = false
		for (const key of ['src', 'poster']) {
			if (!attrs[key]) continue
			const updated = resolveAssetValue(attrs[key])
			if (updated) {
				attrs[key] = updated
				touched = true
			}
		}
		if (entry.candidates) {
			const updated = entry.candidates.map(({ url, descriptor }) => {
				const value = resolveAssetValue(url)
				if (value) touched = true
				return [value || url, descriptor].filter(Boolean).join(' ')
			})
			if (touched) attrs.srcset = updated.join(', ')
		}
		if (touched) {
			replaceTag(entry, entry.tag || 'img', attrs)
		}
	}

	if (cssFiles.size) {
		const snippets = []
		for (const css of Array.from(cssFiles)) {
			const href = joinBasePrefix(basePrefix, css)
			if (linkedHrefs.has(href)) continue
			snippets.push(serializeTag('link', { rel: 'stylesheet', href }))
		}
		if (snippets.length) {
			const insertAt = plan.headEndOffset
			if (insertAt != null) {
				addHole(insertAt, insertAt, snippets.join(''))
			}
		}
	}

	return applyPatches(html, holes)
}
