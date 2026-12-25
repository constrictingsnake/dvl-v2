# Fixture corpus

Saved site responses the adapter tests parse, so CI catches mistakes in our parsing. They can't
catch a site changing. No eBay pages: we only read its API (`docs/sites.md`).

## Browse API fixtures (`ebay-api-*.json`)

Real production responses, saved with `node functions/scripts/fetch-fixture.mjs <name> <listing id>`. The script keeps only the fields we parse, so no seller data is stored. `ebay-api-options.json` was cut by hand from 52 variants to 3 (two in stock, one sold out).

## Yahoo! Japan

`yahoo-*.json`: the fields we read from real pages' `__NEXT_DATA__` (2026-12-25), with image
addresses replaced because they contain a seller id.
