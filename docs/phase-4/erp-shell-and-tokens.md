# Operational portal shell and design tokens (7 Dec 2026)

Applies to the LinusBio MENA admin portal, the laboratory portal and the Partner Portal. The customer portal keeps its
centred layout.

## Navigation
| Width | Layout |
|---|---|
| ≥ 1200 px | Fixed sidebar (248 px) with icon and label; active item highlighted with a start-side bar |
| 768–1199 px | Icon rail (76 px); labels stay as accessible names and tooltips |
| < 768 px | Drawer behind a menu button in the header: opens over a dimmed backdrop, focus moves into it and stays inside, Escape / backdrop / close button close it and return focus to the button |

- Items are filtered by permission exactly as before; the server still authorises every request.
- The header keeps the logo, sign-out and language switch. The logo keeps its aspect ratio at every width.
- Logical CSS properties throughout: in Arabic the sidebar, rail and drawer sit on the right.
- Content width is no longer capped at 1040 px in the operational portals.
- Code: `dist/portal/js/core/shell.js` (mounted from `renderHeader` in `core/app.js`); styles at the end of
  `dist/portal/css/portal.css`; browser test `server/test/e2e/shell.spec.ts` (EN/AR, desktop/tablet/phone).

## Design tokens
Components added in this phase use **semantic tokens only** (`--ui-surface`, `--ui-canvas`, `--ui-text`,
`--ui-text-muted`, `--ui-border`, `--ui-brand`, `--ui-brand-soft`, `--ui-accent`, `--ui-nav-*`, `--ui-danger`,
spacing `--ui-space-*`, shadows, layout sizes). In this release they map to the **current verified palette** (no colour
change). A future approved brand palette is applied by changing these mappings in one block of `portal.css`; existing
components are moved onto the semantic tokens progressively.

## Other interface corrections in this release
- Staff-side sign-in pages: "Forgot password" returns to the same portal's sign-in; the customer sign-in link is not
  offered in their header.
- Destructive actions use a distinct danger style.
- Plural-aware messages (`t()` picks a `key#one` / Arabic plural-category variant when provided).
- Developer references and "coming soon" placeholders removed from operational and customer screens.
- Partner Pickups honours `?status=` in the address.
- Record page clears an earlier message when a new action starts.
- Bilingual "page not found" page for unknown addresses.
