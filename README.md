# Methanol

Opinionated MDX-first static site generator powered by rEFui + Rsbuild.

For full documentation and examples, visit [Methanol Docs](https://methanol.sudomaker.com/).

## Quick start

```bash
# build
npx methanol build

# dev server
npx methanol dev

# preview the production build
npx methanol serve
```

From this repo, use `node bin/methanol.js [dev|build|serve]`.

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

## rEFui compiler

Production builds use the rEFui 0.30 Rspack plugin after JSX lowering. The default `template` mode emits reusable DOM templates for eligible client JSX and TSX. Choose `ops` for renderer operations or `preserve` to keep the original JSX transform. If your project provides its own rEFui runtime, keep it compatible with the compiler version.

Development uses hot reload. The compiler setting applies to production client code. The generator uses the MDX compiler and the rEFui HTML renderer to generate static pages.

## How pages are built

Methanol discovers Markdown, MDX and standalone HTML files together. User pages override theme pages. A Markdown or MDX page takes precedence over a standalone HTML file at the same route. A page like `guide.mdx` produces `guide.html`, while `guide/index.mdx` produces `guide/index.html`.

The [build pipeline](src/build-system.js) assigns each Markdown page to one worker. All workers share the resulting titles and tables of contents before rendering, so navigation can link to headings on other pages. The [MDX cache](src/mdx-cache.js) records local links resolved during compilation. Adding or removing a link target invalidates the cached result.

The [HTML pipeline](src/html/build-html.js) collects assets from rendered and standalone pages. It bundles the required files, rewrites URLs and writes the final HTML. The generator then runs finalization hooks, search indexing, feed generation and offline caching when configured.

## Verification

Run `node --test checks/generator.test.js` to check routing, MDX links, navigation and asset rewriting. The [TLA-ts checks](checks/README.md) cover build ordering, live edits, offline cache ownership, search, paths and blog visibility.

## CLI notes

- `methanol preview` is an alias for `methanol serve`
