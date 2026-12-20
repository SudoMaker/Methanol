# Methanol

Methanol builds documentation sites and blogs from Markdown, MDX and rEFui components.

Read the [0.2.0 upgrade notes](CHANGELOG.md) or visit [Methanol Docs](https://methanol.sudomaker.com/) for examples.

## Quick start

Use Node.js 24 or later. In your site directory, install Methanol and start the development server.

```bash
npm install --save-dev methanol
npx methanol dev
```

Create `pages/index.mdx` to replace the starter page. Build and preview the production output with these commands.

```bash
npx methanol build
npx methanol serve
```

For search, install `pagefind` as a development dependency in the site and enable `pagefind` in the config. From a Methanol source checkout, use `node bin/methanol.js [dev|build|serve]`.

## Project layout

Methanol expects a project like this:

```
pages/        # Markdown, MDX and standalone HTML pages
components/   # JSX/TSX components used by MDX
public/       # static assets copied/served as-is
dist/         # build output
```

Methanol keeps generated working files and its compiled MDX cache under `{pagesDir}/.methanol/`. The directory is safe to delete and should not be committed.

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

Choose hybrid when readers and crawlers need a complete first render without JavaScript. Choose app when reducing the published size matters more. App mode compiles MDX into article regions, shares layout files, and generates a single HTML entry point. An authored standalone HTML file remains independent. Use Markdown or MDX at the site root because app mode owns `index.html`.

**Deployment.** Deploy the whole output directory. Both in-place modes need `assets/navigation/` and `.html.bin` files. The latter contain gzip-compressed JSON. Serve them as binary files without adding a `Content-Encoding` header for the embedded gzip stream.

In app mode, configure the host to serve the site's `index.html` for document routes, including direct visits to nested pages and reloads. Preserve the requested URL. Serve static files, Pagefind and article data directly, returning an error for missing assets. For example, a request for `/guide/install` should receive the shell and a request for `/guide/install.html.bin` should receive the article. Methanol preview handles this automatically.

The shell derives the article filename from the URL. The client bundle includes exceptions for slashless directory links, dotted article names and standalone files. There is no separate route index. The first article identifies its layout and sidebar so the browser can fetch both in parallel. A page without outlets carries its small document wrapper in the article response.

**Search.** With `pagefind: true`, app builds use the site's `pagefind` Node package. Pagefind indexes the article markup in memory, including language, headings, body filters and metadata. Search results use the original routes. App builds accept Pagefind Node API options in `pagefind.build` plus `glob`, `outputPath` and `outputSubdir`. Static and hybrid builds use the CLI.

**Browser support.** App mode requires JavaScript and `DecompressionStream` even on the first visit. The Navigation API enables in-place updates. Without it the browser follows links normally. Hybrid falls back to the HTML document if a payload is unavailable. A shared layout only needs the page head and the theme's [changing regions](themes/README.md#sharing-a-large-sidebar). A layout change also loads the matching layout file.

Methanol starts fetching after 85 ms of pointer hover, keyboard focus or a primary pointer press. It skips speculative requests when the browser reports data saving or a 2G connection. Following a link reuses any pending fetch. A tab keeps up to 32 recently used responses, including the first page and shared fragments, within a budget of 2,097,152 UTF-16 code units. Revisiting a cached article still runs its page hooks.

Set `data-prefetch="false"` on a link to wait for activation or `data-methanol-reload` to request a full document. The URL commits before the article arrives. Use page hooks for work that depends on the destination DOM.

Offline caching is independent. With `pwa: true`, both in-place modes install the site entry, fallback pages and shared assets, then cache other documents on demand. Readers can revisit cached articles offline. A static PWA keeps its existing precache policy.

App mode registers the service worker once the first article is in the DOM. By default the install manifest carries 32 group hashes for on-demand articles. The URL determines the group. New visits fetch the article directly. When a cached article's group changes, the worker reads that group's file from `assets/revisions/` and checks the cached bytes locally. It downloads the article only if the content changed. Deploy the revision files alongside the articles.

Offline readers can keep using cached content until the worker can check the update. A tab checks its cache again after a worker replacement or reconnection. If a precache limit or exclusion selects only some articles, the manifest lists them individually to enforce that selection.

### Page scripts

For `pages/guide.mdx`, put this in `pages/guide.js`. With hybrid or app navigation, Methanol imports the module once and runs `prepare` on each visit, including a direct visit or history traversal. Development uses the same hooks with normal page loads.

```js
export function prepare({ signal }) {
	const article = document.querySelector('article')
	const resize = new ResizeObserver(() => console.log(article.clientWidth))
	resize.observe(article)
	window.addEventListener('beforeprint', () => console.log(document.title), { signal })
	return () => resize.disconnect()
}
```

Keep per-visit effects inside `prepare({ url, signal })`. Leaving the page aborts its signal and runs the returned disposer and any exported `cleanup({ url, signal })`. For async setup, pass the signal to fetch and check it before changing the DOM. A disposer returned after departure runs immediately. A module with only top-level effects requires a new document on departure.

Site-wide scripts can listen on `document` for `methanol:prepare` before component hydration and `methanol:cleanup` before the outgoing DOM is removed. The prepare event carries `{ url, signal }` in `event.detail`. See the [theme guide](themes/README.md) for sharing a navigation tree.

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
