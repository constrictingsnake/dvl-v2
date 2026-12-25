// Save a real Browse API response as an adapter test fixture.
//   node --env-file=<your keys> packages/adapters/scripts/fetch-fixture.mjs <name> <listing id>
// The keys file sets EBAY_CLIENT_ID and EBAY_CLIENT_SECRET. Name it *.local, which git ignores.
// Only the fields below are kept, which drops the seller, location and description.
import { writeFileSync } from 'node:fs';

const KEEP = [
  'itemId',
  'legacyItemId',
  'title',
  'image',
  'price',
  'currentBidPrice',
  'minimumPriceToBid',
  'bidCount',
  'itemEndDate',
  'buyingOptions',
  'estimatedAvailabilities',
  'primaryItemGroup',
];
const trim = (item) => Object.fromEntries(KEEP.filter((k) => k in item).map((k) => [k, item[k]]));

const [name, id] = process.argv.slice(2);
if (!/^[a-z-]+$/.test(name ?? '') || !/^\d+$/.test(id ?? '')) {
  throw new Error('usage: fetch-fixture.mjs <name> <listing id>');
}

const { EBAY_CLIENT_ID: clientId, EBAY_CLIENT_SECRET: clientSecret } = process.env;
if (!clientId || !clientSecret) throw new Error('missing eBay keys');
const auth = await fetch('https://api.ebay.com/identity/v1/oauth2/token', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/x-www-form-urlencoded',
    Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
  },
  body: new URLSearchParams({
    grant_type: 'client_credentials',
    scope: 'https://api.ebay.com/oauth/api_scope',
  }),
});
if (!auth.ok) throw new Error(`token: HTTP ${auth.status}`);
const { access_token } = await auth.json();

const get = async (path) => {
  const res = await fetch(`https://api.ebay.com/buy/browse/v1/item/${path}`, {
    headers: { Authorization: `Bearer ${access_token}`, 'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US' },
  });
  return { status: res.status, body: await res.json() };
};

let { status, body } = await get(`get_item_by_legacy_id?legacy_item_id=${id}`);
if (body.errors?.[0]?.errorId === 11006) {
  ({ status, body } = await get(`get_items_by_item_group?item_group_id=${id}`));
}
if (body.items) body = { items: body.items.map(trim) };
else if (!body.errors) body = trim(body);

const file = new URL(`../fixtures/ebay-api-${name}.json`, import.meta.url);
const capturedAt = new Date().toISOString();
writeFileSync(file, `${JSON.stringify({ capturedAt, status, body }, null, 2)}\n`);
console.log(name, 'HTTP', status, body.title ?? body.items?.length ?? body.errors?.[0]?.errorId);
