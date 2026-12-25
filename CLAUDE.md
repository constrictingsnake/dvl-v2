# Auction Tracker

Chrome extension that tracks saved auctions on eBay and Yahoo! Japan in one dashboard. Everything runs in the browser: no account, no server, nothing to pay for.

An earlier version was built on Firebase; it is in the git history of `main`. The plan for this one, with its decisions and what's left, is in `docs/local-plan.md`.

## Stack

WXT (TypeScript, Vite, MV3), React 18, Tailwind, Zustand, IndexedDB through `idb`, Recharts, Vitest. pnpm workspaces + Turborepo.

## How it works

```
eBay watch button (address only) ─┐
popup, dashboard: add / edit ─────┤
                                  ▼
                     IndexedDB, inside the extension ──► dashboard, popup
                                  ▲
worker, once a minute ────────────┘──► Chrome notifications
   due items ► eBay Browse API (user's own keys) / Yahoo! Japan pages
```

| Where | What |
|---|---|
| `packages/adapters` | per site: which listing a link points at (`sites.ts`), and turning its response into `ItemData` |
| `packages/core` | stored types, limits, check schedule, alert rules, what a check changes, site clients. No storage or browser APIs |
| `apps/extension/lib/db.ts` | the database, all-or-nothing `change()`, change signals between pages |
| `apps/extension/lib/tracking.ts` | everything that reads or writes items |
| `apps/extension/lib/check-loop.ts` | the once-a-minute run |
| `apps/extension/lib/worker.ts` | alarm, notifications, clicks |

Stored types are in `packages/core/src/types.ts`.

## Rules

- **Read a site's terms before supporting it**, and record them in `docs/sites.md`. ShopGoodwill and GovDeals were dropped over theirs.
- **Never read listing data off eBay pages.** Its User Agreement bans it. The content script only notices a click on the watch button and sends the address; data comes from the Browse API (`docs/ebay-browse-api.md`).
- **Never work around a block:** no disguised user agents, proxies, CAPTCHA solving or borrowed cookies. Requests to sites use `credentials: 'omit'`.
- **Never contact Yahoo proxies** (ZenMarket and others). Only use the listing id in the open tab's address.
- **The user's eBay keys stay in their browser.** Never log, export or ship them. eBay forbids sharing keys, so never bundle any.
- **No spending.** Nothing that needs a card or a paid plan.
- **Money is a whole number in the currency's smallest unit** (cents, yen), never a float, always with its currency.
- **Times are epoch milliseconds.** Prefer the site's absolute end time over rendered "2d 3h" text.
- **`nextPollAt` alone decides checking:** set = check once due, null = never.
- **Alerts are saved with the item update, shown, then deleted**, so none are lost or doubled.
- **Chrome can stop the worker at any moment.** Save each result as it comes in, start no request after 45 s, and call `keepAlive` before each one.
- **A site's trouble is never an item's fault.** Outages and refusals pause the site; only listing-specific failures count against an item.
- **Changing the database:** add an `if (from < n)` block in `db.ts` and never edit an old one. Backups from older versions must still import.
- **"Outbid" means the price passed the max bid the user typed in.** No site tells us who the high bidder is; don't claim otherwise.

## Design

Editorial brutalism with one hot-pink pop. When in doubt, add a rule, not a fill.

- **Color:** `bg-neutral-50` pages, `bg-white` where a cell lifts. Text goes `neutral-900` → `500` → `400`. `bg-brand` (`#ec4899`) appears once per view, as a solid fill with white text that turns `neutral-900` on hover. Never pink text.
- **Type:** `font-display` (Bodoni) for titles and item names only. `font-mono`, uppercase, tracked, `text-[9px]` to `text-xs` for data, labels and buttons. Inter for the rest. `font-bold` only on pink.
- **Lines:** always `border-neutral-900`. `border-b-2` between bands, 1px for cards. No rounded corners, shadows or gradients.
- **Layout:** full-width stacked bands, cards in a two-column grid, everything left-aligned.
- **Buttons:** one primary per view. The rest are quiet text or outlined buttons.

## Working on it

- `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test` before every commit. Tests need no network or setup.
- The build goes to `apps/extension/.output-local`, not `.output`, which holds the installed Firebase version.
- Fixtures are real responses with seller details removed (`packages/adapters/fixtures`). They catch parsing mistakes, not a site changing.
- Launch test browsers with `--use-mock-keychain --password-store=basic`, or macOS asks for the user's password.
- Use absolute paths, or `cd` to the root in the same command, so files don't land in nested copies like `apps/extension/apps/`.

## Gotchas

- Inside `change()`, await only database calls. Anything else lets the browser commit early.
- A Zustand selector that builds a new array or object each call loops forever (React error #185). Wrap it in `useShallow`.
- Match clicks with `closest()` on `document`; sites re-render their buttons.
- Yahoo serves a finished auction as a 404 that still has its final price. Only a 404 without a listing means it's gone.
- eBay allows 1,000 new tokens a day and the worker restarts constantly, so the token is saved.
