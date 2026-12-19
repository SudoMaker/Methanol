# Blog Theme

The `blog`, `folio`, `ledger` and `nocturne` themes use the same posts and archive pages. Choose a layout with `--theme` or the `theme` config option.

## Features

- Post list and post pages
- Category/collection views (theme-provided client UI)
- Responsive layout

## Usage

CLI:

```bash
methanol build --theme blog
methanol dev --theme blog
```

Config (`methanol.config.*`):

```js
export default () => ({
	theme: 'blog'
})
```

## Writing a post

Put the introduction in `pages/index.mdx`. A post in `pages/notes/map.mdx` belongs to the `notes` collection. The theme uses the frontmatter title as the headline.

```mdx
---
title: Drawing a map
date: 2026-09-28
categories: [Design, Travel]
excerpt: How I choose which landmarks to include.
---

I start with a pencil sketch of the route.
```

The archive lists the latest ten posts first. Dates display in UTC. Readers can filter by category or top-level directory and share the resulting URL. Hidden pages, descendants of hidden directories and pages in the navigation are omitted from the archive.

## Structure

- `src/page.jsx`: main layout template
- `pages/`: theme pages including `404.mdx` and `offline.mdx`
- `components/`: theme components used by MDX
- `public/`: theme static assets
- `sources/`: theme source mappings (used by `theme.sources`)

## Local development

If you want to use the theme from a local folder (instead of built-in name / npm package), import it in config:

```js
import createBlogTheme from './themes/blog/index.js'

export default () => ({
	theme: createBlogTheme()
})
```
