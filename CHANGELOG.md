# Methanol release notes

## 0.2.4

- Set `llms: true` or run `methanol build --llms` to publish Markdown copies and section-level `llms.txt` indexes in static, hybrid and app builds. Themes using `ExtraHead` link to the current page’s Markdown and nearest index. Exports are off by default.
- Markdown exports reuse the HTML that MDX components render during the build. Wrap interactive examples in `MarkdownFallback` to supply a text version. Use `llms: false` in frontmatter to exclude a page or an entire section at its index.
- Run `methanol check` to find Markdown and MDX compilation errors, broken page links and missing anchors. Add `--json` for structured diagnostics.
- Choose `cloudflare-workers` for Workers Static Assets. With this preset, `methanol deploy` uses `cf` to create a preview by default. Pass `--prod` to publish to production. Existing `cloudflare-pages` projects continue to use Wrangler.

## 0.2.3

- Run Methanol from the repository root when `docs/` contains its own Methanol config and `pages/`. Commands resolve paths from `docs/` in this layout. A root config, root `pages/`, explicit input directory or `--config` takes precedence.
- Fixed `ELOOP` errors when a linked dependency points back to the repository. Page and development asset scans skip `node_modules` and stop at circular links. Separate links to the same content keep their own routes.
- Removed `fast-glob`. Public asset staging, route discovery and offline caching share the same directory walker. Linked assets keep their published URLs, and negative precache patterns take precedence regardless of order.

## 0.2.2

- `methanol deploy` now stops before building or uploading if you pass an invalid dry-run value, negate the flag, or put arguments after `--`. In 0.2.1, inputs such as `--dry-run=1` and `-- --dry-run` could trigger an upload. Use `methanol deploy --dry-run` to preview a deployment.
- `methanol --version` and the build banner now read the same package metadata. This fixes `unknown` or an incorrect version in projects that use pnpm or share CLI dependencies.

## 0.2.1

### Upgrading from 0.2.0

Existing sites can keep their navigation settings and page scripts. Hosting presets are opt-in.

**Deployment warning for 0.2.1.** Use `methanol deploy --dry-run` to preview an upload. Passing `--dry-run=1` or placing the flag after `--` can start a real upload.

- Choose a [hosting preset](README.md#hosting-and-deployment) for Cloudflare Pages, Netlify, Vercel, Nginx, Caddy or Apache. App builds use a fixed set of fallback rules regardless of site size.
- [`methanol deploy`](README.md#hosting-and-deployment) builds the site and runs the provider CLI or rsync. Build hooks can check `isBuild` for both `build` and `deploy`. A dry run still runs build hooks.
- Hybrid and app navigation leave standalone HTML links to the browser. Markdown links and app search results preserve the file URL.
- The service worker respects clean URL redirects and preserves deep links when it needs a fresh copy of the app shell.
- [Page scripts](README.md#page-scripts) can export `onload` and `onunload`. Existing `prepare` and `cleanup` exports keep working.
- Set [`site.copyright`](themes/default/README.md) to display a plain-text notice in the default theme’s footer.

## 0.2.0

### Upgrading from 0.1.x

- Use Node.js 24 or newer. Projects that provide their own rEFui runtime should use the 0.30 line to match the compiler.
- Static HTML remains the default. Existing sites can keep their current hosting setup. Review any CSS that targets the default theme's header, sidebar or code blocks.
- To try in-place navigation with full HTML landing pages, run `methanol build --navigation hybrid`. Move page-specific effects into [prepare and cleanup hooks](README.md#page-scripts) so they run on every visit.
- For a single HTML shell, use `--navigation app`. Configure the host to serve `index.html` for document URLs and serve assets directly. Readers need JavaScript and `DecompressionStream` on the first visit. Install `pagefind` in the site if search is enabled.
- Deploy the complete output together. In-place navigation uses `.html.bin` files and shared layouts. App sites with offline support also need `assets/revisions/`. See [deployment and browser requirements](README.md#in-place-navigation).

### Navigation and offline reading

- Hybrid and app builds reuse the current document in browsers with the Navigation API. Links can prefetch on hover, focus or press. Recent articles stay in memory for return visits.
- App builds derive the requested article from the URL and fetch its layout and sidebar in parallel. Pagefind indexes the articles in memory during the build.
- Custom themes can [share a sidebar and define changing regions](themes/README.md#sharing-a-large-sidebar). A theme can also supply the initial app shell.
- With `pwa: true`, the service worker caches visited articles on demand. App updates use small revision files to check cached pages locally and download changed articles. Cache warming is coordinated across workers.

### Themes and builds

- The default theme adds a compact sidebar, visible-section tracking, mobile navigation drawers, and light and dark code samples with copy controls.
- [Folio, Ledger and Nocturne](themes/README.md#built-in-themes) use the same post metadata, archives, categories and collections as the blog theme.
- Production client components use the rEFui compiler. The `refuiCompiler` option supports `template`, `ops` and `preserve`.
- Build workers share page metadata before rendering. The MDX cache tracks local link targets, and edits made during development startup survive the initial render.
