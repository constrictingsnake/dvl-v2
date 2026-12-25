# Auction sites — access, terms and data

Checked 2026-12-24 from the Mac, with a few plain requests per site. This is our reading of the terms, not legal advice. Re-check before changing a site's mode.

| Site | Mode | Why |
|---|---|---|
| eBay | Polled | Official Browse API (`docs/ebay-browse-api.md`) |
| Yahoo! Japan | Undecided, waiting on the user | Works technically; no explicit scraping ban found, but one clause is unclear |
| ShopGoodwill | No automated access; manual entry only | Terms ban scripts **and browser extensions** without permission |
| GovDeals | Visit-only, pending its terms | Refuses background requests; terms not read yet |

## Yahoo! Japan Auctions

- Listing pages (`auctions.yahoo.co.jp/jp/auction/<id>`) load without login. Data is in `__NEXT_DATA__` at `props.pageProps.initialState.item.detail.item`: `title`, `price`, `taxinPrice`, `bids`, `endTime` (ISO, +09:00), `status`, `isAutomaticExtension`, `isEarlyClosing`.
- `robots.txt` doesn't disallow `/jp/auction/` listing pages and gives no crawl delay. It does disallow `/jp/show/`, `/user/`, watchlists and most filtered searches; we use none of those.
- [LY common terms](https://www.lycorp.co.jp/ja/company/terms/) §15(5) ban improperly operating the service with bots, cheat tools or other technical means. They don't mention scraping by name.
- [Auction guidelines](https://auctions.yahoo.co.jp/special/html/guidelines_pc.html) ban collecting other users' posted content (text and photos included) beyond what a transaction needs. Whether low-volume tracking of items you may bid on falls inside that is unclear. The detailed rules (ガイドライン細則) still need reading.

## ShopGoodwill

- [Terms of use](https://shopgoodwill.com/about/terms-of-use) prohibit, without authorization, "any robot, spider, crawler, scraper, script, browser extension, offline reader or other automated means" to access the service or extract data, developing third-party apps that interact with it, and ignoring `robots.txt`.
- That covers the poller and our content script, so we do neither. Its site does use a JSON endpoint; we have not called it and shouldn't.

## GovDeals

- Every scripted request got a 403, `robots.txt` included. Its terms couldn't be read that way; read them in a browser before building.

## Yahoo! Japan proxies (Buyee, ZenMarket, …)

- Both refuse scripted requests (403), so nothing is ever fetched from them.
- The plan is to use only the Yahoo listing id in the address of the page you have open, and get the data from Yahoo. URL shapes still need confirming from real links.
