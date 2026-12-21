# Default Theme

The default theme keeps the page tree and section links beside the article. On small screens, the header opens each navigation menu. Code samples use the selected light or dark palette and include a copy control.

## Enable

CLI:

```bash
methanol build --theme default
methanol dev --theme default
```

Config:

```js
export default () => ({
	theme: 'default'
})
```

## Authoring

- Add `pages/index.mdx` to replace the starter guide. Level 2 through 4 headings appear in the section list.
- Use a language on fenced code blocks for syntax highlighting and a language label.
- Set `pagefind: true` to enable search in the production build. Open it with ⌘K or Ctrl+K. Use the arrow keys to move between results, Enter to follow a link and Escape to close.
- Set `site.logo` and `site.favicon` or override them in the home page or current page frontmatter.
- Set `site.copyright` to the full notice, such as `'© 2026 Example Studio'`. The footer displays it as plain text. Feed authors still use `site.owner`.
- User `public/` assets override theme-provided `public/` assets.
- Theme pages under `pages/` provide special routes such as `404.mdx` and `offline.mdx`.

