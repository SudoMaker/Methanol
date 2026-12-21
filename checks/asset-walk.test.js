import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import '../src/register-loader.js'
import { state } from '../src/state.js'
import { preparePublicAssets } from '../src/public-assets.js'

const { createSiteBundler } = await import('../src/bundle.js')
const { buildPrecacheManifest, collectPrecacheFiles } = await import('../src/pwa.js')

test('precache negatives take precedence over includes without negating extglobs', async t => {
	const dir = await mkdtemp(resolve('checks/.precache-'))
	t.after(() => rm(dir, { recursive: true, force: true }))
	await mkdir(resolve(dir, 'assets/icons'), { recursive: true })
	await mkdir(resolve(dir, '.well-known'))
	for (const name of ['index.html', 'draft.html', 'demo.js', 'vendor.js', '!literal.js',
		'assets/main.css', 'assets/icons/logo.svg', '.well-known/site.json', '.hidden']) {
		await writeFile(resolve(dir, name), '')
	}
	assert.deepEqual(await collectPrecacheFiles(dir,
		['!**/draft.html', '**/*.{html,js,css,svg}', 'draft.html', '!vendor.js'],
		['assets/*', '!demo.js']
	), ['!literal.js', 'assets/icons/logo.svg', 'index.html'])
	assert.deepEqual(await collectPrecacheFiles(dir, ['!(vendor).js'], []), ['!literal.js', 'demo.js'])
	assert.deepEqual(await collectPrecacheFiles(dir, ['\\!literal.js', '.well-known/*'], []),
		['!literal.js', '.well-known/site.json'])
	assert.deepEqual(await collectPrecacheFiles(dir, ['**/*', '!*.js'], ['assets']),
		['draft.html', 'index.html'])
	assert.deepEqual(await collectPrecacheFiles(dir, ['!**/draft.html'], []), [])
})

test('linked public assets keep their URLs through staging, route discovery and precaching', async t => {
	const previous = { ...state }
	const root = await mkdtemp(resolve('checks/.assets-'))
	t.after(() => Object.assign(state, previous))
	t.after(() => rm(root, { recursive: true, force: true }))
	const theme = resolve(root, 'theme')
	const user = resolve(root, 'public')
	const shared = resolve(root, 'shared')
	const merged = resolve(root, 'merged')
	for (const dir of [theme, user, shared]) await mkdir(dir)
	await writeFile(resolve(theme, 'manual'), 'replaced by a directory')
	await writeFile(resolve(theme, 'style.css'), 'theme')
	await writeFile(resolve(user, 'style.css'), 'site')
	await writeFile(resolve(shared, 'demo.html'), 'linked page')
	await writeFile(resolve(shared, 'logo.svg'), 'linked icon')
	await symlink(shared, resolve(user, 'manual'), 'junction')
	await symlink(shared, resolve(user, 'reference'), 'junction')
	await symlink(user, resolve(shared, 'back'), 'junction')
	if (process.platform !== 'win32') {
		await symlink(resolve(shared, 'demo.html'), resolve(user, 'alias.html'))
		await symlink('missing', resolve(user, 'broken.html'))
	}
	Object.assign(state, {
		THEME_ASSETS_DIR: theme, USER_ASSETS_DIR: user, MERGED_ASSETS_DIR: merged,
		STATIC_DIR: merged, NAVIGATION: 'hybrid', BUILD_BASE: '/',
		PAGES_CONTEXT: { pagesAll: [], htmlByRoute: new Map(), site: { base: '/', navigation: 'hybrid' } }
	})
	await preparePublicAssets()
	assert.equal(await readFile(resolve(merged, 'style.css'), 'utf8'), 'site')
	assert.equal(await readFile(resolve(merged, 'manual/demo.html'), 'utf8'), 'linked page')
	const { rsbuild } = await createSiteBundler({}, null, null, [])
	const { define } = rsbuild.getRsbuildConfig().source
	const paths = ['/manual/demo.html', '/reference/demo.html']
	if (process.platform !== 'win32') paths.unshift('/alias.html')
	assert.deepEqual(JSON.parse(define.__METHANOL_APP_RULES__).standalone, paths)

	const { manifestPath } = await buildPrecacheManifest({
		distDir: merged, options: { precache: { include: ['**/*', '!reference/**'] } }
	})
	const { entries } = JSON.parse(await readFile(manifestPath, 'utf8'))
	const expected = ['/manual/demo.html', '/manual/logo.svg', '/style.css']
	if (process.platform !== 'win32') expected.unshift('/alias.html')
	assert.deepEqual(entries.map(entry => entry.url).sort(), expected)
})
