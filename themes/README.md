# Themes

Methanol ships with built-in themes under `themes/`.

## Built-in themes

| Theme | Layout |
| --- | --- |
| [`default`](default/README.md) | Developer docs with a collapsible sidebar, section navigation and copyable code examples |
| [`blog`](blog/README.md) | A single column of posts in reverse chronological order |
| `folio` | A serif masthead, a lead story and a two-column archive |
| `ledger` | A compact index with persistent navigation and a date column |
| `nocturne` | A dark journal with an illustrated night sky and a single reading column |

The four blog themes share [post metadata, categories and collections](blog/README.md). Switching layouts keeps existing URLs.

## Using a theme

CLI:

```bash
methanol dev --theme folio
methanol build --theme folio
```

Config (`methanol.config.*`):

```js
export default () => ({
	theme: 'folio'
})
```

## Using a local theme (in your project)

Theme name resolution only applies when `theme` is a string (built-in or `methanol-theme-xxx` from `node_modules`).
If your theme lives inside your project, import it and pass the theme object/factory:

```js
import createTheme from './themes/my-theme/index.js'

export default () => ({
	theme: createTheme()
})
```

## Publishing a theme

If you publish a theme as an npm package named `methanol-theme-xxx`, users can enable it via `--theme xxx` or `theme: 'xxx'`.

## Theme structure (convention)

- `index.js`: entrypoint that exports a theme object or a factory function (recommended).
- `src/`: theme runtime/template modules (e.g. `src/page.jsx`).
- `components/`: theme components (used by MDX).
- `pages/`: theme-provided pages (e.g. `_404.mdx`, `offline.mdx`).
- `public/`: theme static assets (merged with user `public/`).
- `sources/`: extra source mappings exposed via `theme.sources`.


## Sharing a large sidebar

Render `<ExtraHead />` in each layout to load the navigation runtime. The [default layout](default/src/page.jsx) shares one static list per navigation root. A custom theme can use the same pattern.

```jsx
const tree = ctx.pagesTree
const share = ctx.site.mode === 'production' && ctx.site.navigation !== 'static'
const href = share ? await ctx.sharedMarkup(tree, () => renderLinks(tree)) : null

return (
	<nav data-methanol-persist={href}>
		<ul data-methanol-fragment={href}>
			{href && ctx.site.navigation === 'app' ? null : await renderLinks(tree)}
		</ul>
	</nav>
)
```

`renderLinks` should return static rEFui HTML nodes with final, base-aware links. The shared content is serialized once per key per worker and written once per distinct result. Keep route-specific values, script tags and client components outside the shared fragment. Use separate keys when the markup differs by language or root. Leave the list inline for exceptional pages that expose a hidden branch.

A matching `data-methanol-persist` key retains the element, including its event listeners. Use unique keys within each document. Update the selected link on `document`'s `methanol:prepare` event using the new route in `meta[name="methanol-navigation"]`'s `data-route`. Use the event's `detail.signal` to scope any listeners to that visit.

For a fixed layout, mark every changing region with `data-methanol-outlet`. Use separate, non-nested regions for the article, contents rail and any route-specific controls. Keep hydration markers inside their owning outlet or persistent element. The build shares the remaining markup between pages with identical layouts. On a matching layout the runtime replaces just the outlets in document order. On a different layout or a page without outlets, it replaces the body and carries over matching persistent elements.

The browser can report navigation success while the previous article is still visible. Read the new DOM on `methanol:prepare`. On `methanol:cleanup`, release any transient state such as an open search dialog that would otherwise stay mounted.

## App entry point

App builds use rEFui to serialize the head and outlets separately. A template without outlets supplies a head and body. Include a `head`, a `body`, and `<ExtraHead />` in every layout. Keep startup modules in the same order across routes and put page-specific setup and cleanup in [page scripts](../README.md#page-scripts). The app shell loads the common modules and styles once. The first `methanol:prepare` event runs when the requested article is in the DOM.

An optional `theme.appShell({ site, withBase, HTMLRenderer })` can return `{ head, body }` with static rEFui nodes, for example a discovery link or a site-wide notice. Those nodes appear in the initial `index.html`. Include any content that must stay visible after startup in the regular page template too.
