# Checking Methanol with TLA-ts

Run the bounded safety checks from the repository root with the [TLA-ts CLI](https://www.tla-ts.com/llms.txt). These models were checked with version 0.0.22.

```sh
for model in checks/*.tla.ts; do
	tla "$model" -noTE -deadlock || exit 1
done
```

`-deadlock` disables deadlock detection because the workflows can finish. The checks cover safety within the listed bounds. They make no claims about eventual progress.

| Check | Bounds and property |
| --- | --- |
| [Blog](blog.tla.ts) | One post, two site bases and all combinations of hidden page, hidden ancestor and navigation membership. Only an eligible post can appear alongside the three special routes in the input. |
| [Paths](paths.tla.ts) | Six base values and four directories. Normalization is stable and collection names come from the first path segment. |
| [Build](build.tla.ts) | Two workers, four stages and success or failure at each reply. Rewriting requires a complete, successful render and bundle. |
| [Development cache](dev-cache.tla.ts) | One page, one worker snapshot and one edit, either in place or replacing the context. Cached HTML must match the current source. |
| [Cache ownership](lease.tla.ts) | Two contenders for the same exclusive Web Lock. At most one can warm the cache, including while another request waits. |
| [Search](search.tla.ts) | Two queries and up to two batches each. Clearing, closing, failures and out-of-order completions cannot expose stale results. |
| [Navigation](navigation.tla.ts) | Two visits with independently delayed responses, view transitions and setup completion. Only the current visit may commit and keep its resources. |

The blog and path checks import production functions. The other checks model transitions in [the build](../src/build-system.js), [dev server](../src/dev-server.js), [service worker](../src/client/sw.js) and [search component](../themes/shared/search.jsx). Review those transitions when the implementations change. Directly checking arbitrary application files has limited coverage. TLA-ts cannot load all Node and JSX imports or provide browser globals, and may skip async functions and untyped inputs.

## Generator regression checks

Run `node --test checks/*.test.js` from the repository root. The tests use the actual parsers, compiler, navigation context, HTML rewrite code, article decoder and response cache.

On a production preview, monitor document and fetch requests with the service worker disabled. Hover over a link for more than 85 ms and activate it while its response is delayed. Expect one shared `.html.bin` request and a browser loading state that ends before the response arrives. Quickly crossing the link or setting `data-prefetch="false"` should produce no speculative request. Return to the first page and go Forward. Both pages should come from memory. Follow a link to a heading in a different article and check the target and history.

For both `--navigation hybrid` and `--navigation app`, serve a production build. Follow a link between two articles, then go Back and Forward. Verify the sidebar node stays connected, the highlighted link follows the URL and the scroll position returns. Delay a response and follow a second link. Only the second page should appear. Visit a page with a script twice and verify one setup per visit and one cleanup per departure. With a controlling service worker, revisit a cached page offline and reload it. Disable JavaScript and confirm hybrid still shows the complete sidebar.

In hybrid and app builds, hover over a link to a standalone `custom.html`, then follow it. Expect one document load and no `custom.html.bin` request. Repeat with the clean URL `/custom` on preview and with a controlling service worker. An explicit `.html` link to an MDX article should still navigate in place.

For an app build, count the published HTML files. Expect one `index.html` plus any standalone HTML assets. Open a deep URL with a query and heading directly. Verify it serves the same initial shell as the homepage, followed by the correct article and heading. Search in each language and open a result. After service worker installation, reload that first deep link offline and try an unread page. The first should be readable and the second should show the offline page.

On a fresh app visit with a throttled connection, verify the first article request goes directly to the payload for the URL. There should be no `routes.json` or `assets/revisions/` request. For a shared sidebar the layout and menu should overlap in the network trace. A page with no outlets should need neither request.

For an app PWA update, cache two articles in the same revision file and a third in a different file. Publish a body edit to one of the first two and update the worker. Revisit all three in the same tab. Check the server log for one revision file, one changed article and no requests for unchanged articles. Repeat with the browser offline immediately after the update. The old content should be readable. Reconnect and revisit the article to see the edit without reloading the tab.

For an end-to-end check, build the same site with `node bin/methanol.js build -j 1` and `node bin/methanol.js build -j 3`. Compare HTML from both builds, including nested indexes and any standalone HTML pages. With `node bin/methanol.js dev`, change a heading on a page without a frontmatter title. Check the sidebar and previous and next links after reload. A throwing `preBundle` hook should exit with a nonzero status without waiting for a worker.

## Regression cases

- **Startup edit.** The worker took a snapshot, an in-place edit completed, then the old compile and render published that snapshot under a fresh cache version. The dev server now checks the version before applying compiled metadata and again before caching rendered HTML. To exercise the race, pause worker MDX compilation with an asynchronous remark plugin, edit the file, wait for the dev reload, then release the worker. The title, navigation and body must show the edit after startup completes.
- **Concurrent warming.** Two jobs could read an empty lease, then each write and verify its own ID before the other finished. The service worker now holds the same site-scoped Web Lock from checkpoint lookup through the final committed write. A worker also shares its pending promise across activation and messages. Without Web Locks, that sharing only covers a single worker instance.

For a browser regression check, serve a PWA build over localhost. Fail one request after the initial install batch and verify that IndexedDB records its index. Hold the retry open and send several `METHANOL_WARM_MANIFEST` messages. Check that only one retry is in flight, release it and confirm that `warmIndex` reaches `-1`. Another message should cause no further downloads. Open a cached page offline.
