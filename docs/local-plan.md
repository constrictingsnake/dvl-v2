# Local-only version: plan

Branch `local-only`, off `main` at the Phase 5 merge. Proposed 2026-12-25; confirm the decisions before step 1.

**Goal:** the extension does everything itself. Install it and it works: no account, no Firebase, no Mac poller, nothing for us to host or pay for.

**Workflow:** same as the earlier phases (review-a-draft, one commit per step, resume from the first unchecked box). **Load-bearing, slow down here:** steps 2, 3 and 4. Where this file and CLAUDE.md disagree, this file wins on this branch.

## How it works

```
eBay page ──watch button click──────┐
popup, dashboard ──add / edit───────┤
                                    ▼
                        IndexedDB, inside the extension ──► dashboard, popup
                                    ▲
service worker, once a minute ──────┘──► Chrome notifications
   due items ► eBay API (your own keys) / Yahoo! Japan page
```

## Decisions

- **Storage is IndexedDB**, not `chrome.storage`. The worker and the dashboard both write, and only IndexedDB has transactions, which is what stops a check from overwriting an edit made at the same moment. Other open pages hear about changes over a `BroadcastChannel`.
- **Times become plain numbers** (epoch ms). Firestore's `Timestamp` goes away.
- **Everyone uses their own eBay keys.** eBay's API License Agreement forbids sharing keys with third parties, and anything shipped in an extension can be read. Keys are typed into a settings screen, stay in that browser, and are left out of backups.
- **eBay needs keys** (user's call, 2026-12-25). Its rules don't allow reading listing pages, so the API is the only source. Saving an eBay listing without keys explains this and links to settings. Yahoo! Japan needs no setup.
- **Checks run only while Chrome is open.** Chrome fires one missed alarm after sleep, and everything overdue is checked then. Price history has gaps, and an eBay auction that ended long ago may have no final price.
- **Runs fit in a minute.** A run starts no new request after 45 s and leaves the rest due for the next one. Chrome stops a quiet worker after about 30 s, so the run makes a cheap browser call before each request to stay alive. Yahoo keeps its 5 s gap, so about 9 Yahoo listings a minute.
- **No run lease.** An extension has one worker, so an in-memory "already running" check is enough. The daily call budget and the pause after repeated failures stay, saved per site.
- **Alerts are saved with the item update, shown, then cleared.** If the worker dies in between, the next run shows them; none are lost or doubled.
- **Yahoo requests send no cookies** (`credentials: 'omit'`): same public page as today, never the user's session. The no-workarounds rule for blocks still applies.
- **It installs next to the current version:** its own extension id, name and build folder.
- **Backup is a file** you export and import, because removing the extension deletes its data.

**Lost:** sync between computers, updates while Chrome is closed.
**Out of scope:** Chrome Web Store, sync, importing from Firebase (re-add the few items), new sites.

## What happens to the code

| Part | |
|---|---|
| Site readers (`packages/adapters`), dashboard and popup UI, design | keep |
| Check schedule, alert rules, what each check writes (`functions/src/poll/{schedule,alerts,outcome}.ts`), eBay and Yahoo clients | move to `packages/core`, swap `Timestamp` for numbers |
| Saving items, live updates, the check loop, alert delivery | rewrite against IndexedDB |
| Sign-in, security rules, Cloud Functions, launchd poller, kill-switch, emulators | delete, in step 8 |

## Steps

- [x] **0. Check the rules for sharing it.** ✅ Findings in `docs/sites.md`. Yahoo! Japan's detailed rules don't mention automated reading. eBay bans reading its pages, so both versions stopped doing that; the watch button sends only the address.
- [x] **1. Prove the risky part.** ✅ 2026-12-25: a throwaway extension in Chrome for Testing 151 got an eBay token, a live eBay listing, a live Yahoo auction, a missing one (404) and a flea market item. Not repeated in the user's own Chrome. The local version builds to `apps/extension/.output-local` as "Auction Tracker (local)". ⚠️ Launch test browsers with `--use-mock-keychain`, or macOS asks the user for their password. Separate id, name and build folder, so building this branch can't touch the installed version. Then a bare worker that mints an eBay token, looks up one listing, and reads one Yahoo page, from a real Chrome extension. *Done-when: all three work in the user's Chrome, and the current extension is unaffected. If Yahoo or eBay refuses requests from an extension, stop and rethink.*
- [x] **2. Shared logic.** ✅ `packages/core`; site types moved into `packages/adapters`. The Firebase copies in `functions/` stay until step 8. eBay's token can now be saved between worker restarts (`tokens` option): eBay allows only 1,000 new ones a day. Create `packages/core` with the types, limits, schedule, alert rules, outcomes and site clients, free of Firebase and Node. *Done-when: the existing tests for them pass there with only their time values changed.*
- [x] **3. Storage.** ✅ `apps/extension/lib/{db,tracking,settings}.ts`, not used by the screens or worker yet. All multi-part writes go through `change()`, which undoes everything on any error (the browser alone doesn't). Tests use a simulated database; also run in Chrome for Testing with 50 checks and 50 edits at once, a failed save, and a restart. Per-site state gets its code in step 4. Items, history, alerts and per-site state in IndexedDB; add, capture, edit, retry, remove, and change events. *Done-when: today's item-write tests pass against it; a check and an edit at the same moment lose neither; a removed item isn't recreated.*
- [x] **4. Check loop.** ✅ `apps/extension/lib/{check-loop,worker,notify,housekeeping}.ts`, `packages/core/src/site-state.ts`. Also run as the real extension in Chrome for Testing against a fake Yahoo: a 40 s run survived, and a worker killed mid-request lost nothing. With no internet, items aren't blamed. eBay is skipped until there are keys (step 6). The one-minute alarm, due items per site, budget, failure pause, short runs, alerts, and a daily cleanup of old history. *Done-when: today's poller tests that still apply pass; killing the worker mid-run loses nothing and repeats no alert; a day of missed alarms catches up without a burst at Yahoo.*
- [x] **5. Screens.** ✅ `apps/extension/{components,entrypoints,store}`, `lib/actions.ts`. Adding, retrying and changing alerts ask the worker to check right away. The extension no longer contains Firebase or needs the `identity` and `storage` permissions. Clicked through in Chrome for Testing with a fake Yahoo; the user's own check is still to come. eBay items stay pending until step 6. Dashboard and popup on local storage; sign-in removed. *Done-when: everything the dashboard does today works, checked by hand.*
- [x] **6. Settings.** ✅ `components/{Settings,EbayKeysNotice}.tsx`, `lib/{ebay-keys,backup}.ts`. The test looks up listing 1, which doesn't exist: "not found" means the keys work (checked on the real eBay). Import only adds what's missing, and checks every field. eBay keys with a "test my keys" button and a short how-to, default reminder, export and import. Without keys, saving an eBay listing points to this screen. *Done-when: wrong keys get a clear message; export, reinstall, import brings everything back; keys are never in the export or the logs.*
- [x] **7. Site-changed notice.** ✅ `components/Notices.tsx`, `readTroubles` in `lib/check-loop.ts`. In the dashboard and the popup. Also says so when eBay stops accepting keys that used to work (only a real refusal counts, not an outage or a used-up daily limit); "Test my keys" clears it once they work again. Each person runs their own copy, so it's a dashboard banner: "Yahoo! Japan may have changed its pages. Check for an update." *Done-when: a broken fixture shows it, an outage doesn't.*
- [x] **8. Remove Firebase.** ✅ The last Firebase version is on `main`. The fixture script moved to `packages/adapters/scripts`. ⚠️ The Mac poller runs from `functions/` in the main folder and needs its `node_modules`, so don't run `pnpm install` there on this branch while the poller is in use. Delete `functions/`, `packages/firebase`, the rules and the emulator setup; simplify CI; rewrite README and CLAUDE.md. *Done-when: no Firebase in the build or lockfile; tests and CI pass.*
- [ ] **9. Real use, then decide.** Run it next to the current version for a few days. *Done-when: prices, reminders and final prices match. Then the user decides whether to merge. If so, tag the last Firebase version first. Stopping the Mac poller and closing the Firebase project are separate decisions.*
