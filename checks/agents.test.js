import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

test('check returns structured source diagnostics without evaluating MDX or writing a build', async t => {
	const root = await mkdtemp(resolve('checks/.check-'))
	t.after(() => rm(root, { recursive: true, force: true }))
	const docs = join(root, 'docs')
	const pages = join(docs, 'pages')
	await mkdir(pages, { recursive: true })
	await writeFile(join(docs, 'methanol.config.mjs'), `export default () => {
		console.log('config log')
		return { site: { base: '/docs/' }, preBuild() { throw Error('Unexpected build') } }
	}`)
	const check = () => spawnSync(process.execPath, [resolve('bin/methanol.js'), 'check', '--json'], { cwd: root, encoding: 'utf8' })
	await writeFile(join(pages, 'guide.mdx'), 'export const x = (() => { throw Error("Never execute") })()\n\n# Guide\n\n## Go\n\n## Go')
	await writeFile(join(pages, 'index.mdx'), '---\r\ntitle: Start\r\n---\r\n# Start\n\n[bad](guide#missing)\n\n[no](gone)\n\n[slash](guide/?x#go)')
	const result = check()
	assert.equal(result.status, 1)
	assert.match(result.stderr, /config log/)
	const report = JSON.parse(result.stdout)
	assert.equal(report.ok, false)
	assert.deepEqual(report.diagnostics.map(d => d.code), ['missing-anchor', 'missing-page', 'trailing-slash'])
	assert.equal(report.diagnostics[0].file, 'pages/index.mdx')
	assert.equal(report.diagnostics[0].line, 6)
	assert.equal(report.diagnostics[0].column, 1)
	assert.equal(report.diagnostics[2].suggestion, '/docs/guide?x#go')
	await writeFile(join(pages, 'index.mdx'), '# OK\n\n[mdx](guide.mdx#go-1) [page](/docs/guide#go) [here](#ok) [external](https://example.org/x)\n\n`[no](gone)`')
	const ok = check()
	assert.equal(ok.status, 0, ok.stdout + ok.stderr)
	assert.deepEqual(JSON.parse(ok.stdout), { ok: true, pages: 2, diagnostics: [] })
	await writeFile(join(pages, 'index.mdx'), '# Bad\n\n<Open>')
	const failed = check()
	assert.equal(failed.status, 1)
	assert.equal(JSON.parse(failed.stdout).diagnostics[0].code, 'compile')
	await writeFile(join(pages, 'index.mdx'), '---\ntitle: One\ntitle: Two\n---\n# Invalid frontmatter')
	const invalid = check()
	assert.equal(invalid.status, 1)
	const [error] = JSON.parse(invalid.stdout).diagnostics
	assert.equal(error.code, 'frontmatter')
	assert.equal(error.file, 'pages/index.mdx')
	assert.equal(error.line, 3)
	assert.deepEqual((await readdir(pages)).sort(), ['guide.mdx', 'index.mdx'])
	assert.deepEqual((await readdir(docs)).sort(), ['methanol.config.mjs', 'pages'])
})
