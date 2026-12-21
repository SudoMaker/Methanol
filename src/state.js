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

import { existsSync } from 'node:fs'
import { resolve } from 'path'
import yargs from 'yargs/yargs'
import { hideBin } from 'yargs/helpers'
import pkg from '../package.json' with { type: 'json' }

export const hostingTargets = ['cloudflare-pages', 'cloudflare-workers', 'netlify', 'vercel', 'nginx', 'caddy', 'apache']

const withCommonOptions = (y) =>
	y
		.positional('input', {
			describe: 'Pages directory',
			type: 'string',
			nargs: 1
		})
		.positional('output', {
			describe: 'Output directory',
			type: 'string',
			nargs: 1
		})
		.option('input', {
			alias: 'i',
			describe: 'Pages directory',
			type: 'string',
			requiresArg: true,
			nargs: 1
		})
		.option('components', {
			describe: 'Components directory',
			type: 'string',
			requiresArg: true,
			nargs: 1
		})
		.option('assets', {
			describe: 'Assets/public directory',
			type: 'string',
			requiresArg: true,
			nargs: 1
		})
		.option('output', {
			alias: 'o',
			describe: 'Output directory',
			type: 'string',
			requiresArg: true,
			nargs: 1
		})
		.option('config', {
			alias: 'c',
			describe: 'Config file path',
			type: 'string',
			requiresArg: true,
			nargs: 1
		})
		.option('site-name', {
			describe: 'Site name override',
			type: 'string',
			requiresArg: true,
			nargs: 1
		})
		.option('owner', {
			describe: 'Site owner override',
			type: 'string',
			requiresArg: true,
			nargs: 1
		})
		.option('port', {
			describe: 'Port for dev/preview',
			type: 'number',
			requiresArg: true,
			nargs: 1
		})
		.option('host', {
			describe: 'Host for dev/preview',
			type: 'string',
			coerce: (value) => {
				if (value == null) return null
				if (value === true || value === '' || value === 'true') return true
				return value
			}
		})
		.option('intermediate-dir', {
			describe: 'Write intermediate HTML output to a directory',
			type: 'string',
			requiresArg: true,
			nargs: 1
		})
		.option('emit-intermediate', {
			describe: 'Emit intermediate HTML output to the default build dir',
			type: 'boolean',
			default: false
		})
		.option('highlight', {
			describe: 'Enable or disable code highlighting',
			type: 'boolean',
			default: undefined
		})
		.option('jobs', {
			alias: 'j',
			describe: 'Worker thread count (0 for auto)',
			type: 'number',
			requiresArg: true,
			nargs: 1
		})
		.option('verbose', {
			alias: 'v',
			describe: 'Enable verbose output',
			type: 'boolean',
			default: false
		})
		.option('base', {
			describe: 'Base URL override',
			type: 'string',
			requiresArg: true,
			nargs: 1
		})
		.option('search', {
			describe: 'Enable or disable search indexing (pagefind)',
			type: 'boolean',
			default: undefined
		})
		.option('theme', {
			describe: 'Theme to use (name or path)',
			type: 'string',
			requiresArg: true,
			nargs: 1
		})
		.option('rss', {
			describe: 'Enable or disable feed output',
			type: 'boolean',
			default: undefined
		})
		.option('atom', {
			describe: 'Output Atom feed instead of RSS',
			type: 'boolean',
			default: undefined
		})
		.option('navigation', {
			describe: 'Production page navigation',
			choices: ['static', 'hybrid', 'app']
		})
		.option('pwa', {
			describe: 'Enable or disable PWA support',
			type: 'boolean',
			default: undefined
		})

const withBuildOptions = y => withCommonOptions(y)
	.option('llms', { type: 'boolean', describe: 'Publish llms.txt indexes and Markdown copies of visible pages' })
	.option('hosting', {
		describe: 'Generate routing rules for the deployment host',
		choices: hostingTargets,
		requiresArg: true
	})
	.option('project', { type: 'string', requiresArg: true, describe: 'Worker name or Cloudflare Pages, Netlify or Vercel project' })

const parser = yargs(hideBin(process.argv))
	.scriptName('methanol')
	.version(pkg.version)
	// Keep tokens after -- out of the command name, even before a subcommand is selected.
	.parserConfiguration({ 'populate--': true })
	.usage('Usage: $0 <command> [options]')
	.command('dev [input]', 'Start the Methanol dev server', withCommonOptions)
	.command('check [input]', 'Check Markdown, MDX and internal links without building', y => withCommonOptions(y)
		.option('json', { type: 'boolean', describe: 'Print machine-readable diagnostics' })
		.strict())
	.command('build [input] [output]', 'Build the static site', withBuildOptions)
	.command('deploy [input] [output]', 'Build and deploy the site', y => withBuildOptions(y)
		.parserConfiguration({ 'camel-case-expansion': false, 'populate--': true })
		.option('branch', { type: 'string', requiresArg: true, describe: 'Cloudflare Pages deployment branch' })
		.option('preview-name', { type: 'string', requiresArg: true, describe: 'Cloudflare Workers preview name (defaults to the CI or Git branch)' })
		.option('prod', { type: 'boolean', describe: 'Publish to production on Cloudflare Workers, Netlify or Vercel' })
		.option('target', { type: 'string', requiresArg: true, describe: 'Rsync destination for a self-hosted server' })
		.option('dry-run', { type: 'boolean', describe: 'Build and show the deployment command without uploading' })
		.check(args => {
			// Yargs coerces unrecognized boolean values to false and leaves
			// arguments after -- unparsed. Neither should authorize an upload.
			if (args['dry-run'] === false) return 'Use --dry-run without a value or omit it to deploy.'
			if (args['--']?.length) return 'Put deployment options before --.'
			return true
		})
		.strict())
	.command('serve [input] [output]', 'Serve the production build', withCommonOptions)
	.command('preview [input] [output]', false, withCommonOptions)
	.help()
	.wrap(null)

const argv = parser.parseSync()
const parsedCommand = argv._[0] ? String(argv._[0]) : null
const isServeCommand = parsedCommand === 'serve' || parsedCommand === 'preview'
const rawInput = argv.input || null
const rawOutput = argv.output || null
const normalizedInput = isServeCommand && rawInput && !rawOutput ? null : rawInput
const normalizedOutput = isServeCommand && rawInput && !rawOutput ? rawInput : rawOutput

const findConfig = root => {
	for (const ext of ['js', 'mjs', 'cjs', 'ts', 'jsx', 'mts', 'cts', 'tsx']) {
		const file = resolve(root, 'methanol.config.' + ext)
		if (existsSync(file)) return file
	}
}

// A repository can contain a complete site in docs/. Only use it when the
// usual fallback would otherwise treat that entire project as page content.
let PROJECT_ROOT = resolve('.')
let configPath = argv.config || findConfig(PROJECT_ROOT)
if (!configPath && !normalizedInput && !existsSync('pages') && existsSync('docs/pages')) {
	configPath = findConfig('docs')
	if (configPath) PROJECT_ROOT = resolve('docs')
}

export const cli = {
	argv,
	version: pkg.version,
	command: parsedCommand,
	showHelp: () => parser.showHelp(),
	CLI_INTERMEDIATE_DIR: argv['intermediate-dir'] || null,
	CLI_EMIT_INTERMEDIATE: Boolean(argv['emit-intermediate']),
	CLI_HOST: argv.host ?? null,
	CLI_PORT: typeof argv.port === 'number' ? argv.port : null,
	CLI_PAGES_DIR: normalizedInput,
	CLI_COMPONENTS_DIR: argv.components || null,
	CLI_ASSETS_DIR: argv.assets || null,
	CLI_OUTPUT_DIR: normalizedOutput,
	CLI_CONFIG_PATH: configPath,
	CLI_SITE_NAME: argv['site-name'] || null,
	CLI_OWNER: argv.owner || null,
	CLI_CODE_HIGHLIGHTING: typeof argv.highlight === 'boolean' ? argv.highlight : null,
	CLI_JOBS: typeof argv.jobs === 'number' && Number.isFinite(argv.jobs) ? argv.jobs : null,
	CLI_VERBOSE: Boolean(argv.verbose),
	CLI_BASE: argv.base || null,
	CLI_SEARCH: typeof argv.search === 'boolean' ? argv.search : undefined,
	CLI_THEME: argv.theme || null,
	CLI_RSS: typeof argv.rss === 'boolean' ? argv.rss : undefined,
	CLI_ATOM: typeof argv.atom === 'boolean' ? argv.atom : undefined,
	CLI_PWA: typeof argv.pwa === 'boolean' ? argv.pwa : undefined
}

export const state = {
	PROJECT_ROOT,
	ROOT_DIR: PROJECT_ROOT,
	SITE_NAME: 'Methanol Site',
	SITE_OWNER: null,
	SITE_BASE: null,
	BUILD_BASE: null,
	PAGES_DIR: resolve(PROJECT_ROOT, 'pages'),
	COMPONENTS_DIR: resolve(PROJECT_ROOT, 'components'),
	STATIC_DIR: resolve(PROJECT_ROOT, 'public'),
	BUILD_DIR: resolve(PROJECT_ROOT, 'build'),
	DIST_DIR: resolve(PROJECT_ROOT, 'dist'),
	INTERMEDIATE_DIR: null,
	THEME_COMPONENTS_DIR: null,
	THEME_PAGES_DIR: null,
	THEME_PUBLIC_DIR: null,
	THEME_ENV: null,
	USER_THEME: null,
	USER_SITE: null,
	USER_RSBUILD_CONFIG: null,
	REFUI_COMPILER_MODE: 'template',
	NAVIGATION: 'static',
	LLMS_ENABLED: false,
	HOSTING: null,
	USER_MDX_CONFIG: null,
	USER_ASSETS_DIR: null,
	THEME_ASSETS_DIR: null,
	MERGED_ASSETS_DIR: null,
	PAGES_CONTEXT: null,
	SOURCES: [],
	PAGEFIND_ENABLED: false,
	PAGEFIND_OPTIONS: null,
	PAGEFIND_BUILD: null,
	RSS_ENABLED: false,
	RSS_OPTIONS: null,
	PWA_ENABLED: false,
	hooks: {},
	STARRY_NIGHT_ENABLED: false,
	STARRY_NIGHT_OPTIONS: null,
	WORKER_JOBS: 0,
	GFM_ENABLED: true,
	PWA_OPTIONS: null,
	CURRENT_MODE: 'production',
	RESOLVED_MDX_CONFIG: undefined,
	RESOLVED_RSBUILD_CONFIG: undefined
}
