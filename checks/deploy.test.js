import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { resolve, sep } from 'node:path'
import { deploymentCommand, runDeployment } from '../src/deploy.js'
import { hostingRules } from '../src/hosting.js'

const dist = resolve('site output')

test('hosted app fallbacks keep physical files and scope rewrites to the site base', () => {
	const site = { base: '/docs/', navigation: 'app' }
	assert.equal(hostingRules({ ...site, hosting: 'cloudflare-pages' }), null)
	assert.deepEqual(hostingRules({ ...site, hosting: 'netlify' }), {
		name: '_redirects', content: '/docs/* /docs/index.html 200\n'
	})
	const vercel = hostingRules({ ...site, hosting: 'vercel' })
	assert.equal(vercel.name, 'vercel.json')
	const { cleanUrls, rewrites } = JSON.parse(vercel.content)
	assert.equal(cleanUrls, true)
	assert.equal(rewrites.length, 1)
	assert.equal(rewrites[0].source, '/docs/(.*)')
	assert.equal(rewrites[0].destination, '/docs/')
	assert.equal(rewrites[0].has[0].key, 'accept')
	for (const navigation of ['static', 'hybrid']) {
		assert.equal(hostingRules({ ...site, navigation, hosting: 'netlify' }), null)
		const file = hostingRules({ ...site, navigation, hosting: 'vercel' })
		assert.deepEqual(JSON.parse(file.content), { cleanUrls: true })
	}
})

test('self-hosted fallback rules use the base and check for an article only in app mode', () => {
	for (const hosting of ['nginx', 'caddy', 'apache']) {
		const site = { hosting, base: '/docs-v1.2/' }
		for (const navigation of ['static', 'hybrid', 'app']) {
			const { content } = hostingRules({ ...site, navigation })
			assert.ok(content.includes(site.base))
			assert.equal(content.includes('.html.bin'), navigation === 'app')
		}
	}
	for (const base of ['/docs/*/', '/bad\nlocation /', '/$uri/', '/docs"/']) {
		assert.throws(() => hostingRules({ hosting: 'nginx', base, navigation: 'app' }), /base/)
	}
})

test('deploy uses the existing build, with command-line destination overrides and explicit production flags', () => {
	const options = { project: 'docs', branch: 'preview' }
	assert.deepEqual(deploymentCommand('cloudflare-pages', dist, options, { project: 'other' }),
		['wrangler', 'pages', 'deploy', dist, '--project-name', 'other', '--branch', 'preview'])
	assert.deepEqual(deploymentCommand('netlify', dist, { project: 'docs' }),
		['netlify', 'deploy', '--dir', dist, '--no-build', '--site', 'docs'])
	assert.deepEqual(deploymentCommand('vercel', dist, { project: 'docs' }, { prod: true }),
		['vercel', 'deploy', dist, '--project', 'docs', '--prod'])
	for (const host of ['nginx', 'caddy', 'apache']) {
		const plan = deploymentCommand(host, dist, { target: 'host:/srv/docs' })
		assert.equal(plan[0], 'rsync')
		assert.deepEqual(plan.slice(-3), ['--', dist + sep, 'host:/srv/docs'])
		assert.ok(!plan.includes('--delete'))
		assert.equal(plan.some(arg => arg.startsWith('--exclude=')), host !== 'apache')
	}
})

test('deploy rejects ambiguous destinations, mistyped dry runs and failed commands', () => {
	assert.throws(() => deploymentCommand(null, dist), /hosting/)
	assert.throws(() => deploymentCommand('vercel', dist), /project/)
	assert.throws(() => deploymentCommand('nginx', dist), /target/)
	assert.throws(() => deploymentCommand('netlify', dist, { project: 'a', branch: 'b' }), /branch/)
	assert.throws(() => deploymentCommand('cloudflare-pages', dist, {}, { prod: true }), /prod/)
	const typo = spawnSync(process.execPath, ['bin/methanol.js', 'deploy', '--dry-rnu'], { encoding: 'utf8' })
	assert.notEqual(typo.status, 0)
	assert.match(typo.stderr, /Unknown argument: dry-rnu/)
	const command = [process.execPath, '-e', 'process.exit(7)']
	runDeployment(command, true)
	assert.throws(() => runDeployment(command, false), /exited with 7/)
})

test('deploy rejects false or ignored dry-run flags before loading a site', () => {
	// Exercise the actual argument parser without starting a build or an uploader.
	const script = `import { cli } from './src/state.js'
		console.log(JSON.stringify([cli.command, cli.argv['dry-run']]))`
	const parse = (...args) => spawnSync(process.execPath,
		['--input-type=module', '-e', script, '--', 'methanol', ...args], { encoding: 'utf8' })
	for (const args of [['--dry-run=1'], ['--dry-run=yes'], ['--dry-run', 'false'], ['--no-dry-run'], ['--', '--dry-run']]) {
		const result = parse('deploy', ...args)
		assert.notEqual(result.status, 0)
		assert.match(result.stderr, /Use --dry-run|Put deployment options before --/)
	}
	assert.deepEqual(JSON.parse(parse('--', 'deploy', '--dry-run').stdout), [null, null])
	assert.deepEqual(JSON.parse(parse('deploy', 'pages', 'dist', '--dry-run').stdout), ['deploy', true])
	assert.deepEqual(JSON.parse(parse('deploy', 'pages', 'dist').stdout), ['deploy', null])
})
