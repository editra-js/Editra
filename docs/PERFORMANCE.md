# Editra Performance and Memory Benchmarks

## Budgets

| Metric | Release budget |
|---|---:|
| Security test document | 1,000 paragraphs |
| Default document input | 5 MiB maximum |
| Default DOM complexity | 50,000 nodes / depth 100 |
| Default media input | 10 MiB per file |
| History memory | 20 MiB |
| Command burst | 120 commands/second |
| Input work | One keyed `requestAnimationFrame` batch |

## Automated method

`EditraCore.stressTest({ paragraphs: 1000 })` initializes a hidden editor, inserts the generated document, waits for two animation frames, dispatches an input event, records initialization/render/input timings and history size, then destroys the instance. The enterprise browser test also verifies that the editor reference, sanitizer reference, listeners, observers, URLs, maps, and history are released through `destroy()`.

Run installed Chrome and Edge checks:

```shell
npm run test:browser:installed
```

Run Chromium, Firefox, and WebKit through Playwright:

```shell
npx playwright install chromium firefox webkit
npm run test:cross-browser
```

Run **npm run test:stress** separately on an idle machine. The Chromium
test times initialization, rendering 1,000 and 10,000 paragraphs, three
synchronous input events, rich paste, undo and redo. Each timing includes
two animation frames. A separate 200-row table checks pagination and HTML
export. The test checks disposal and reinitialization, including object URL
revocation, pending work, and history capped at four entries and 4 MiB for
this fixture.

[Windows sample](../tests/production/benchmarks-win32.json) records a single
local run in milliseconds. Compare repeated runs on matching hardware and
browser builds. These values are diagnostic only. A burst shares one change
callback and layout refresh. A command closes the burst to preserve callback
order. Snapshot and DOM work still scales with document size, so large
documents can block typing even when callbacks are batched.

## Large-document strategy

- Keyed updates coalesce to one animation frame.
- History has both count and byte caps.
- Pagination, export, find/replace, and stress utilities process chunks.
- Heavy plugins remain lazy until configured or invoked.
- Document, node, depth, media, and command limits fail closed.
- Mutation/resize observers, global listeners, object URLs, dialogs, timers, and animation frames are removed on destroy.

For documents approaching the configured maximum, applications should paginate
on the server, store structured blocks, load sections on demand, and use
application-level virtualization. Editra's page guides are optimized, but the
browser still owns the contentEditable DOM.
