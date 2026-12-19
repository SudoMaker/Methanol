// The server and hydrated archive both use filterBlogPosts. Each kind of
// hidden entry and each nav exclusion is independent of the site's base.
import { filterBlogPosts } from '../themes/blog/src/post-utils.js'

let count = 0
let unexpectedPage = false
let expected = false

export const openArchive = (base: '' | '/docs', hidden: boolean, ancestorHidden: boolean, inNav: boolean) => {
	const href = base + '/notes/map'
	const nav = inNav ? [{ href }] : []
	const posts = filterBlogPosts([
		{ routePath: '/', routeHref: base + '/' },
		{ routePath: '/404', routeHref: base + '/404' },
		{ routePath: '/offline', routeHref: base + '/offline' },
		{ routePath: '/notes/map', routeHref: href, hidden, hiddenByParents: ancestorHidden }
	], nav)
	count = posts.length
	unexpectedPage = count > 0 && posts[0].routeHref !== href
	expected = !hidden && !ancestorHidden && !inNav
}

export const visibility = () => !unexpectedPage && count === (expected ? 1 : 0)
