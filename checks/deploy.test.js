import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { deploymentCommand, runDeployment } from '../src/deploy.js'
import { hostingRules, writeHostingRules } from '../src/hosting.js'

const dist = resolve('site output')

test('Workers serves clean URLs, scopes app fallback to the base and keeps config out of public assets', async t => {
	const root = await mkdtemp(resolve('checks/.worker-'))
	t.after(() => rm(root, { recursive: true, force: true }))
	const site = {
		hosting: 'cloudflare-workers', pagesDir: resolve(root, 'pages'), distDir: resolve(root, 'site output'),
		navigation: 'app', base: '/guide/v1/'
	}
	const config = 'cloudflare.config.ts'
	await mkdir(site.distDir)
	await writeFile(resolve(root, config), 'existing config')
	assert.throws(() => hostingRules(site), /--project/)
	const rules = hostingRules(site, 'docs')
	await writeHostingRules(site, null, rules)
	const path = pathToFileURL(resolve(rules.deployDir, config))
	const { worker } = (await import(path)).default
	assert.equal(worker.name, 'docs')
	assert.deepEqual(worker.assets, {
		htmlHandling: 'auto-trailing-slash', notFoundHandling: 'single-page-application', basePath: '/guide/v1'
	})
	assert.equal(await readFile(resolve(root, config), 'utf8'), 'existing config')
	assert.deepEqual(await readdir(site.distDir), [])
	runDeployment([process.execPath, '--input-type=module', '-e',
		"import config from './cloudflare.config.ts'; if (config.worker.name !== 'docs') process.exit(1)"
	], false, rules.deployDir)
	for (const navigation of ['hybrid', 'static']) {
		const full = { ...site, navigation, base: '/' }
		await writeHostingRules(full, null, hostingRules(full, 'other'))
		const { worker } = (await import(path.href + '?' + navigation)).default
		assert.equal(worker.name, 'other')
		assert.deepEqual(worker.assets, { htmlHandling: 'auto-trailing-slash', notFoundHandling: '404-page' })
	}
	await assert.rejects(writeHostingRules(site, root, rules), /public\/cloudflare.config.ts/)
	assert.throws(() => hostingRules({ ...site, distDir: rules.deployDir }, 'docs'), /output directory/)
})

test('Workers uses native cf directory deployments and keeps production and preview flags separate', () => {
	const command = flags => deploymentCommand('cloudflare-workers', dist, { project: 'docs' }, flags)
	assert.deepEqual(command(), ['cf', 'previews', 'deploy', dist])
	assert.deepEqual(command({ 'preview-name': 'feature' }), ['cf', 'previews', 'deploy', dist, '--preview-name', 'feature'])
	assert.deepEqual(command({ prod: true }), ['cf', 'deploy', dist])
	assert.throws(() => command({ prod: true, 'preview-name': 'demo' }), /preview-name/)
	assert.throws(() => command({ branch: 'main' }), /branch/)
	assert.throws(() => command({ target: 'host:dir' }), /project/)
	assert.throws(() => command({ 'preview-name': '--prod' }), /Invalid/)
	assert.throws(() => deploymentCommand('cloudflare-workers', dist), /project/)
	assert.throws(() => deploymentCommand('cloudflare-pages', dist, { project: 'docs' }, { 'preview-name': 'demo' }), /preview-name/)
})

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
