# Auction Tracker

A Chrome extension that keeps the auctions you're watching in one place, with live prices and alerts before they close. Works with eBay and Yahoo! Japan (auctions and flea market).

Everything runs and stays in your browser. There's no account and no server.

## What it does

- Saves a listing when you click eBay's watch button, paste a link, or press "Track this page" in the popup. ZenMarket pages for Yahoo! Japan listings work too.
- Checks prices, bids and end times in the background, more often as an auction gets close to ending.
- Notifies you when an auction is about to end, a price crosses your line, or the price passes your max bid.
- Charts each item's price history.
- Exports everything to a file, and imports it again.

## Install

You need [Node 22](https://nodejs.org) and [pnpm](https://pnpm.io).

```
pnpm install
pnpm build
```

Then open `chrome://extensions`, turn on Developer mode, click "Load unpacked" and pick `apps/extension/.output-local/chrome-mv3`.

After updating the code, run both commands again and press the extension's reload button.

### eBay keys

Yahoo! Japan works right away. eBay only shares listing data with people who have their own free developer keys, so each person needs their own. Open the dashboard, go to Settings, and follow the steps there. The keys stay in your browser and are left out of backups.

## Good to know

- It only checks while Chrome is open. Anything overdue is checked when Chrome starts again.
- Removing the extension deletes your items, so export a backup first.
- "Outbid" means the price passed the max bid you typed in. No site tells us who the high bidder is.
- Nothing syncs between computers.

## Development

```
pnpm dev        # opens a browser that reloads on changes
pnpm test
pnpm typecheck
pnpm lint
pnpm format
```

`apps/extension` is the extension, `packages/core` decides what to check and when, and `packages/adapters` reads each site. See `CLAUDE.md` for how it fits together, and `docs/sites.md` for what each site allows.
