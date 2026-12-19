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

