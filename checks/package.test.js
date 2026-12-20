import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = new URL('../', import.meta.url)
const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))

test('the public module leaves command line arguments to its caller', () => {
	const script = `import { extractExcerpt } from '${pkg.main}'
		console.log(extractExcerpt({ content: 'host program' }))`
	for (const flag of ['--help', '--version']) {
		const output = execFileSync(process.execPath, ['--input-type=module', '-e', script, '--', 'host.js', flag], {
			cwd: root, encoding: 'utf8'
		})
		assert.equal(output.trim(), 'host program')
	}
})

test('the public module can be bundled for a browser without Node shims', async () => {
	await build({ entryPoints: [fileURLToPath(new URL(pkg.main, root))], bundle: true, platform: 'browser', write: false })
})

test('the CLI reports the package version', () => {
	const output = execFileSync(process.execPath, [pkg.bin.methanol, '--version'], { cwd: root, encoding: 'utf8' })
	assert.equal(output.trim(), pkg.version)
})
