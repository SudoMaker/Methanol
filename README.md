# Methanol

Methanol builds documentation sites and blogs from Markdown, MDX and rEFui components.

Read the [release notes and upgrade guide](CHANGELOG.md) or visit [Methanol Docs](https://methanol.sudomaker.com/) for examples.

## Quick start

Use Node.js 24 or later. In your site directory, install Methanol and start the development server.

```bash
npm install --save-dev methanol
npx methanol dev
```

Create `pages/index.mdx` to replace the starter page. Check the source and links, then build and preview the site.

```bash
npx methanol check
npx methanol build
npx methanol serve
```

For search, install `pagefind` as a development dependency in the site and enable `pagefind` in the config. To publish [Markdown and `llms.txt` indexes](#documentation-for-agents), use `npx methanol build --llms`.

From a Methanol source checkout, use `node bin/methanol.js [dev|check|build|serve|deploy]`.

## Project layout

Methanol expects a project like this:

```
pages/        # Markdown, MDX and standalone HTML pages
components/   # JSX/TSX components used by MDX
public/       # static assets copied/served as-is
dist/         # build output
```

Methanol keeps generated working files and its compiled MDX cache under `{pagesDir}/.methanol/`. The directory is safe to delete and should not be committed.

You can run Methanol from a repository root that contains a separate docs site. If the root has neither a Methanol config nor `pages/`, and `docs/` contains both, Methanol runs from `docs/`. This includes loading its config and resolving relative paths there. An explicit input directory or `--config` takes precedence. A plain `docs/` directory still works as a fallback for `pages/`.

Page discovery skips `node_modules` and stops at circular symbolic links. Separate links to the same content keep their own routes.

## Configuration

Create `methanol.config.{js,mjs,cjs,ts,jsx,tsx,mts,cts}` and export a function:

```js
export default () => ({
	// optional: search (Pagefind)
	pagefind: {
		enabled: true
	},

	// optional: code highlighting (Starry Night, default: enabled)
	starryNight: false,

	// optional: worker thread count (0 = auto)
	jobs: 0,

	// optional: rEFui compiler mode for production client components
	refuiCompiler: 'template',

	// optional: pwa support
	pwa: true,

	// optional: site metadata
	site: {
		base: '/docs/'
	},

	// optional: extend the underlying Rsbuild configuration
	rsbuild: {
		output: {
			sourceMap: true
		}
	},

	// optional: built-in theme
	theme: 'default'
})
```

## Themes

Use `default` for developer documentation. For a blog, choose `blog`, `folio`, `ledger`, or `nocturne`. Try `methanol dev --theme folio` or set `theme: 'folio'` in your config. See the [theme guide](themes/README.md) for layouts and customization.

## Documentation for agents

Set `llms: true` in your config or run `methanol build --llms` to publish [llms.txt](https://llmstxt.org/) indexes and Markdown in static, hybrid or app mode. This is off by default. Use `--no-llms` to disable it for one build.

Start at `/llms.txt` and follow links to section or language indexes such as `/guide/llms.txt` and `/zh/llms.txt`. A page at `/guide/install` has a Markdown copy at `/guide/install.md`. Directory pages use `index.md`. Links respect `site.base`. Themes using `ExtraHead` advertise the Markdown alternative and the nearest index in the page head. The app shell advertises the root index.

Methanol keeps Markdown prose, links, tables and fenced code. For components in MDX it converts the HTML from the regular build to Markdown, including output from `.static.jsx`, `.static.tsx` and theme components. It waits for async components and uses the rendered children in their final order. No second render is needed for the export. Scripts, hydration data, hidden elements and form controls are skipped.

If an example needs a browser, wrap it in `MarkdownFallback`. Readers still get the interactive example. The Markdown copy gets the `content` string in its place, with local links rewritten to the corresponding Markdown files.

```mdx
<MarkdownFallback content="Run `methanol dev` to preview the site. See [setup](setup.mdx).">
  <PreviewDemo />
</MarkdownFallback>
```

Use a string expression for multiline Markdown and an empty string to omit decorative content. Use inline Markdown for fallbacks inside a paragraph. Themes can use `components.MarkdownFallback` inside a component supplied to `PageContent`. A fallback only changes the exported text. The component still needs to support the normal site build.

Standalone HTML, theme pages, drafts and explicitly hidden pages stay out of the export. Use `llms: false` in a page's frontmatter to omit it. On a section index this also omits the section's descendants. Review the exported text before publishing. These settings only affect the agent files.

### Check links and source files

```bash
npx methanol check
npx methanol check --json
```

`check` loads the site config and compiler plugins, compiles user Markdown and MDX, and checks local page links and heading IDs. It skips rendering, deployment, build hooks and external URL requests. It cannot verify IDs generated by components at runtime. A failed check exits with status 1.

The JSON report contains `ok`, `pages` and `diagnostics`. Source diagnostics include a code, message, project-relative file and one-based line and column. Link errors include `href` and, when available, a suggested replacement in `suggestion`.

## In-place navigation

Choose a production mode with `navigation` or `methanol build --navigation hybrid`.

| Mode | Direct visit | Internal navigation |
| --- | --- | --- |
| `static` (default) | Full HTML | Browser loads a new document |
| `hybrid` | Full HTML, including the sidebar | Fetches the article and keeps the shared layout mounted |
| `app` | One `index.html` shell loads the requested article with JavaScript | Fetches the article and keeps the shared layout mounted |

```js
export default () => ({
	navigation: 'hybrid',
	pwa: true
})
```

Choose hybrid when readers and crawlers need a complete first render without JavaScript. Choose app when reducing the published size matters more. App mode compiles MDX into article regions, shares layout files, and generates a single HTML entry point. Use Markdown or MDX at the site root because app mode owns `index.html`.

In both modes, standalone HTML files in `pages/` and `public/` open in a new document. Methanol skips article prefetch and in-place navigation for these links. Link directly to the filename, for example `/custom.html`, so the host can serve it before applying any shell rewrite.

**Deployment.** Deploy the whole output directory. Both in-place modes need `assets/navigation/` and `.html.bin` files. The latter contain gzip-compressed JSON. Serve them as binary files without adding a `Content-Encoding` header for the embedded gzip stream.

In app mode, configure the host to serve the site's `index.html` for document routes, including direct visits to nested pages and reloads. Preserve the requested URL. Serve static files, Pagefind and article data directly. For example, a request for `/guide/install` should receive the shell and a request for `/guide/install.html.bin` should receive the article. Methanol preview handles this automatically. See [hosting and deployment](#hosting-and-deployment) for production presets.

The shell derives the article filename from the URL. The client bundle includes exceptions for slashless directory links, dotted article names and standalone files. There is no separate route index. The first article identifies its layout and sidebar so the browser can fetch both in parallel. A page without outlets carries its small document wrapper in the article response.

**Search.** With `pagefind: true`, app builds use the site's `pagefind` Node package. Pagefind indexes the article markup in memory, including language, headings, body filters and metadata. Search results use the original routes. App builds accept Pagefind Node API options in `pagefind.build` plus `glob`, `outputPath` and `outputSubdir`. Static and hybrid builds use the CLI.

**Browser support.** App mode requires JavaScript and `DecompressionStream` even on the first visit. The Navigation API enables in-place updates. Without it the browser follows links normally. Hybrid falls back to the HTML document if a payload is unavailable. A shared layout only needs the page head and the theme's [changing regions](themes/README.md#sharing-a-large-sidebar). A layout change also loads the matching layout file.

Methanol starts fetching after 85 ms of pointer hover, keyboard focus or a primary pointer press. It skips speculative requests when the browser reports data saving or a 2G connection. Following a link reuses any pending fetch. A tab keeps up to 32 recently used responses, including the first page and shared fragments, within a budget of 2,097,152 UTF-16 code units. Revisiting a cached article still runs its page hooks.

Set `data-prefetch="false"` on a link to wait for activation or `data-methanol-reload` to request a full document. The URL commits before the article arrives. Use page hooks for work that depends on the destination DOM.

Offline caching is independent. With `pwa: true`, both in-place modes install the site entry, fallback pages and shared assets, then cache other documents on demand. Readers can revisit cached articles offline. A static PWA keeps its existing precache policy.

Precache patterns match paths relative to the output directory. To select HTML outside `drafts/`, set `pwa.precache.include` to `['**/*.html', '!drafts/**']`. Negative patterns and `pwa.precache.exclude` take precedence over positive matches in any order. Linked assets use their published paths.

App mode registers the service worker once the first article is in the DOM. By default the install manifest carries 32 group hashes for on-demand articles. The URL determines the group. New visits fetch the article directly. When a cached article's group changes, the worker reads that group's file from `assets/revisions/` and checks the cached bytes locally. It downloads the article only if the content changed. Deploy the revision files alongside the articles.

Offline readers can keep using cached content until the worker can check the update. A tab checks its cache again after a worker replacement or reconnection. If a precache limit or exclusion selects only some articles, the manifest lists them individually to enforce that selection.

### Page scripts

For `pages/guide.mdx`, put this in `pages/guide.js`. With hybrid or app navigation, Methanol imports the module once and calls `onload` after component hydration on each visit, including the first visit, Back and Forward. Development uses the same hooks with normal page loads.

```js
export function onload({ signal }) {
	const article = document.querySelector('article')
	const resize = new ResizeObserver(() => console.log(article.clientWidth))
	resize.observe(article)
	window.addEventListener('beforeprint', () => console.log(document.title), { signal })
	return () => resize.disconnect()
}
```

Both `onload` and the optional `onunload` receive `{ url, signal }` for the visit. When you leave, Methanol aborts the signal, calls `onunload` and runs any cleanup function returned by `onload`. For async work, pass the signal to `fetch` and check it before changing the DOM. A cleanup function returned after departure runs immediately.

The original names `prepare` and `cleanup` still work. If you export both names for a hook, Methanol calls only the new one. A module with only top-level effects requires a new document on departure. Static builds load page scripts as ordinary modules.

Site-wide scripts can listen on `document` for `methanol:prepare` before component hydration and `methanol:cleanup` before the outgoing DOM is removed. The prepare event carries `{ url, signal }` in `event.detail`. See the [theme guide](themes/README.md) for sharing a navigation tree.

## Hosting and deployment

Use `methanol build --navigation app --hosting netlify` to generate routing rules without uploading the site. The `hosting` option is off by default. Each preset uses a fixed set of rules regardless of the number of pages. Static and hybrid builds keep their full HTML pages.

| `hosting` | Routing | Deployment tool |
| --- | --- | --- |
| `cloudflare-workers` | Workers Static Assets serves clean URLs under `site.base`. App mode falls back to the shell. Static and hybrid sites use 404 pages. | Cloudflare CLI (`cf`) |
| `cloudflare-pages` | Pages automatically serves the root shell for unmatched paths. A top-level `404.html` disables this, so use `404.mdx` in app mode. | Wrangler |
| `netlify` | App builds write an unforced fallback in `_redirects`. Existing files take priority. | Netlify CLI |
| `vercel` | `vercel.json` enables clean URLs and adds a fallback for HTML requests in app mode. Deploy the output as the project root. | Vercel CLI |
| `nginx` | Include `nginx.conf` in your server block. | rsync |
| `caddy` | Import the generated `Caddyfile` in your site block. | rsync |
| `apache` | Serve the generated `.htaccess` with `mod_rewrite` and `AllowOverride FileInfo`. Disable MultiViews. | rsync |

The server snippets resolve real files first and check for a matching article before serving the shell. On hosts that return the shell for missing files, Methanol treats an HTML response to an article request as a missing page. The build stops if a generated rules file would overwrite your own.

Set a default destination in your config or pass the corresponding CLI flags. Switching hosts on the command line ignores the configured destination.

```js
export default () => ({
	navigation: 'app',
	hosting: 'cloudflare-pages',
	deploy: { project: 'my-docs', branch: 'preview' }
})
```

```bash
npx methanol deploy --dry-run
npx methanol deploy --hosting cloudflare-workers --project my-docs --preview-name review --dry-run
npx methanol deploy --hosting netlify --project my-docs --dry-run
npx methanol deploy --hosting caddy --target docs@example.org:/srv/docs/ --dry-run
```

`deploy` runs the production build and then invokes the installed deployment tool. Use `--dry-run` without a value to build the site and print the upload command. Check the destination, then omit the flag to upload.

If you use 0.2.1, [upgrade to 0.2.2 or later](CHANGELOG.md) before deploying. In 0.2.1, passing `--dry-run=1` or placing the flag after `--` can start a real upload.

Build hooks run even on a dry run. Check `isBuild` to handle both `build` and `deploy`, or `isDeploy` to handle only `deploy`.

- Cloudflare Workers uses [`cf` directory deployments](https://developers.cloudflare.com/cf/projects/#deploy-a-static-assets-directory). Run `cf auth login` before uploading. The default is `cf previews deploy` with the CI or Git branch as the preview name. Pass `--preview-name` for a custom name or when there is no branch. Use `--prod` to publish with `cf deploy`.
- Cloudflare Pages uses `--project` and an optional `--branch`. Wrangler can publish to production if the selected or current branch is the project's production branch.
- Netlify and Vercel use `--project`. Both create previews unless you pass `--prod`.
- Self-hosted sites use `--target` or `deploy.target`. rsync leaves old files in place. When switching to app mode, use a clean destination so older HTML pages cannot shadow the shell. Install the Nginx and Caddy snippets separately. Apache's `.htaccess` travels with the site.

For Workers, choose a name dedicated to this static site. Both `build` and `deploy` take the Worker name from `--project` or `deploy.project`. Methanol writes `cloudflare.config.ts` under `{pagesDir}/.methanol/cloudflare-workers/` and runs `cf` there with the finished output directory. Your project's own Cloudflare config stays untouched and its settings do not apply. For a Worker with server code or custom bindings, use your own deployment pipeline.

For a site mounted at `/docs/`, set `site.base` to `/docs/`. Workers uses `assets.basePath` to mount the files automatically. Other hosts need the output placed under that path.

## rEFui compiler

Production builds use the rEFui 0.30 Rspack plugin after JSX lowering. The default `template` mode emits reusable DOM templates for eligible client JSX and TSX. Choose `ops` for renderer operations or `preserve` to keep the original JSX transform. If your project provides its own rEFui runtime, keep it compatible with the compiler version.

Development uses hot reload. The compiler setting applies to production client code. The generator uses the MDX compiler and the rEFui HTML renderer to generate static pages.

## How pages are built

Methanol discovers Markdown, MDX and standalone HTML files together. User pages override theme pages. A Markdown or MDX page takes precedence over a standalone HTML file at the same route. In static and hybrid builds, `guide.mdx` produces `guide.html`, while `guide/index.mdx` produces `guide/index.html`. App builds write the articles to `guide.html.bin` and `guide/index.html.bin` and share one HTML shell.

The [build pipeline](src/build-system.js) assigns each Markdown page to one worker. All workers share the resulting titles and tables of contents before rendering, so navigation can link to headings on other pages. The [MDX cache](src/mdx-cache.js) records local links resolved during compilation. Adding or removing a link target invalidates the cached result.

The [HTML pipeline](src/html/build-html.js) collects assets from rendered and standalone pages. It bundles the required files, rewrites URLs and writes the final HTML. The generator then runs finalization hooks, search indexing, feed generation and offline caching when configured.

## Verification

In the source checkout, run `npm test` to check the package entry points, routing, MDX links, navigation, asset rewriting and offline updates. The [TLA-ts checks](https://github.com/SudoMaker/Methanol/blob/master/checks/README.md) cover build ordering, live edits, navigation, offline cache ownership, search, paths and blog visibility.

## CLI notes

- `methanol preview` is an alias for `methanol serve`
