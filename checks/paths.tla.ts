// Exercise actual source functions on paths used by themes and subpath builds.
import { normalizeBasePrefix } from '../src/base.js'
import { normalizePath } from '../src/path-utils.js'
import { getCollection } from '../themes/blog/src/post-utils.js'

let base = ''
let dir = ''
let collection = ''

export const changeBase = (value: '/' | './' | ' /docs/ ' | '/docs' | 'docs' | '/guide/part/') => {
	base = normalizeBasePrefix(value)
}
export const openPost = (value: '' | 'notes' | 'notes\\2026' | 'travel/asia') => {
	dir = normalizePath(value)
	collection = getCollection({ dir }) || ''
}
export const stableBase = () => normalizeBasePrefix(base) === base
export const portable = () => !dir.includes('\\') && normalizePath(dir) === dir
export const topLevelCollection = () => dir === '' ? collection === '' : dir.startsWith('notes') ? collection === 'notes' : collection === 'travel'
