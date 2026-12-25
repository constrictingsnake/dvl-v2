# Auction sites — access, terms and data

Checked 2026-12-24 from the Mac, with a few plain requests per site. This is our reading of the terms, not legal advice. Re-check before changing a site's mode.

| Site | Mode | Why |
|---|---|---|
| eBay | Polled | Official Browse API (`docs/ebay-browse-api.md`) |
| Yahoo! Japan | Polled, slowly | No explicit scraping ban found, but one clause is unclear; the user accepted that on 2026-12-24 |
| ShopGoodwill | Not supported (dropped 2026-12-25) | Terms ban scripts **and browser extensions** without permission |
| GovDeals | Not supported (dropped 2026-12-25) | Agreement bans storing listing data, and bots or similar tools |

## eBay

- [User Agreement](https://www.ebay.com/help/policies/member-behaviour-policies/user-agreement?id=4259), read 2026-12-25: no "robot, spider, scraper, data mining tools, data gathering and extraction tools, or other automated means" to access its services without permission. The Browse API is the permitted way in.
- ⚠️ `ebay.content.ts` reads listing pages, in both versions, so it likely falls under that. Taking only the listing number from the address and getting the rest from the API would avoid it.
- API License Agreement: keys may not be shared with third parties, so each person needs their own.

## Yahoo! Japan Auctions

- Listing pages (`auctions.yahoo.co.jp/jp/auction/<id>`) load without login. Data is in `__NEXT_DATA__` at `props.pageProps.initialState.item.detail.item`: `title`, `price`, `taxinPrice`, `bids`, `endTime` (ISO, +09:00), `status`, `isAutomaticExtension`, `isEarlyClosing`.
- `robots.txt` doesn't disallow `/jp/auction/` listing pages and gives no crawl delay. It does disallow `/jp/show/`, `/user/`, watchlists and most filtered searches; we use none of those.
- [LY common terms](https://www.lycorp.co.jp/ja/company/terms/) §15(5) ban improperly operating the service with bots, cheat tools or other technical means. They don't mention scraping by name.
- [Auction guidelines](https://auctions.yahoo.co.jp/special/html/guidelines_pc.html) ban collecting other users' posted content (text and photos included) beyond what a transaction needs. Whether low-volume tracking of items you may bid on falls inside that is unclear. The [detailed rules](https://guide-ec.yahoo.co.jp/notice/rules/auc/detailed_regulations.html), read 2026-12-25, don't mention automated reading. They ban automatic *listing* tools, excessive load, and hiding your IP address; we do none of those. The flea market's [guidelines](https://paypayfleamarket.yahoo.co.jp/guide/guideline/) have the same clause about collecting content.

- The flea market (`paypayfleamarket.yahoo.co.jp/item/<id>`) also loads without login, and its `robots.txt` allows item pages. Auctions appear there under their auction id; its own listings have ids like `z755382954`, which the auction site answers with 404.
- ⚠️ A finished auction is **also a 404**, but the page still has all its data with `status: "closed"` and the final price. Only a 404 without a listing means it's gone.
- Sellers can have unsold auctions relisted automatically: same id, new end time, still `open`.
- A missing listing is a 404 on both. Shops add tax: use `taxinPrice` / `taxinBidorbuy` when present. A fixed price is listed as `bidorbuy` equal to `initPrice`.
- `SOLD` as the flea market's ended status is assumed, not yet seen. Any other status counts as an error, never as ended.

## ShopGoodwill

- [Terms of use](https://shopgoodwill.com/about/terms-of-use) prohibit, without authorization, "any robot, spider, crawler, scraper, script, browser extension, offline reader or other automated means" to access the service or extract data, developing third-party apps that interact with it, and ignoring `robots.txt`.
- That covers the poller and our content script, so we do neither. Its site does use a JSON endpoint; we have not called it and shouldn't.

## GovDeals

- Every scripted request got a 403, `robots.txt` included.
- User Agreement effective 2026-09-17 (same one for AllSurplus and Liquidation.com), pasted by the user:
  - §2 bans "spiders, crawlers, robots or any other similar means" and "data-mining activities".
  - Appendix D: users may not "record, store, duplicate, reproduce" listing data, nor access the site to develop a product with "substantially similar" features.
- Storing a price is what a tracker does, so reading pages in the user's own browser doesn't solve it. Supporting it would need their written permission.

## Yahoo! Japan proxies (Buyee, ZenMarket, …)

- Both refuse scripted requests (403), so nothing is ever fetched from them.
- The plan is to use only the Yahoo listing id in the address of the page you have open, and get the data from Yahoo. ZenMarket's `product.aspx?shop=jdirectitemsflea&itemCode=<id>` is confirmed from a real link; `auction.aspx?itemCode=<id>` is from memory. Buyee isn't supported yet (no real link to check against).
