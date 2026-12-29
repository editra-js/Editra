# Accessibility and browser release checks

Run **npm run test:cross-browser** for Chromium, Firefox and WebKit.
Set PLAYWRIGHT_EDGE_EXECUTABLE_PATH to add installed Edge and
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH to exercise installed Chrome.
Firefox can ignore clipboard data supplied to synthetic events. Test fixtures
supply the missing data directly. Verify actual clipboard permissions and
native pastes from Word, Excel and Google Docs on each target OS.

The keyboard suite covers both themes and host types. Check arrow keys,
Home and End on the toolbar, Escape to the editor, menu focus return,
and Tab between table cells. Listen for one polite row and column update.
Focusable fields expose their label, required status and optional hint.
Test Delete and undo on a field, then check the narrow toolbar's Delete object
button with touch. Classic reflows. Word preserves physical page dimensions
and may need horizontal scrolling inside the workspace.

## Visual review

Run **npm run test:visual** with the same Windows Chrome build and fonts.
Review diffs before using **npm run test:visual:update** to explicitly
replace baselines in tests/production/__screenshots__. The ten captures
pair desktop light and phone dark states across both themes with lists,
tables, chart media, a field, menus, dialogs, Classic source and Word A4
landscape. Other platforms require separately reviewed baselines.

## Manual release checks

- With NVDA or JAWS, VoiceOver and TalkBack, verify reading order, labels,
  table coordinates and field hints. Check focus after closing overlays,
  dialogs and context menus, including when their opener was removed.
- Test keyboard-only editing, visible focus, RTL, high contrast, forced colors,
  browser zoom at 200% and 400%, and control reachability at 320 CSS pixels.
  The automated checks sample contrast and editor zoom only.
- On real iOS and Android devices check native selection handles, long press,
  soft keyboard, scrolling, object deletion, table actions and resize gestures.
  Automated touch dragging uses Chromium's DevTools protocol.

Automated results do not establish WCAG conformance. Manual assistive
technology testing and an independent accessibility review remain necessary.
