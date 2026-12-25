import { defineConfig } from 'wxt';

// See https://wxt.dev/api/config.html
export default defineConfig({
  // Not .output: Chrome has the Firebase version loaded from there.
  outDir: '.output-local',
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'Auction Tracker (local)',
    description:
      'Track saved eBay and Yahoo! Japan auctions in one dashboard, on your own computer.',
    // `identity` powers chrome.identity.launchWebAuthFlow for Google sign-in (step 7).
    // alarms + notifications + storage: checking for alerts each minute, showing
    // them, and remembering which were shown (lib/alert-delivery.ts).
    // activeTab: the popup reads the open page's address for "Track this page".
    // unlimitedStorage: without it Chrome may delete the saved items when the disk is full.
    permissions: [
      'identity',
      'alarms',
      'notifications',
      'storage',
      'activeTab',
      'unlimitedStorage',
    ],
    // Where checks get their data. Pages at these addresses aren't touched.
    host_permissions: [
      'https://api.ebay.com/*',
      'https://auctions.yahoo.co.jp/*',
      'https://paypayfleamarket.yahoo.co.jp/*',
    ],
    // Public key derived from extension-local.pem (private key NOT committed).
    // Pins the extension ID to: bjfimijaakjgbmffhpkidaafpciolngd, so this installs next to the
    // Firebase version instead of replacing it. Sign-in does not work under this id;
    // it goes away in step 5 of docs/local-plan.md.
    key: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA85d8v6k8KZxjwHwEa31hNaXPqCgVma1WGZTpLiO2pIhCPsXSTTBfDOnyZsOjRBCZJtfahJT0HpuJ2J3bI25jPYVCneAef5nC9zRzdjbCS0YzIHLu64tX7NCtOXpqrRijfIwddESGSOSU4+YvAgcDrPfu4cXOqA+TRIRA6HRUI/ZwEwt08IYKSS2+X5EqKKdK8F+6B+WqpWljuDWcdGAhE5aEoefgVa8A8KQckSIforRIbjjIBcsD37rd6NEFz4amN+mG06ZPqLCGbaJACRMfl0YexpSoMpz0fxO3xgIyzaMFFzNit++G44aoiT4mtcV7RcTsUFaHmK7Ws75Z2N7A+QIDAQAB',
  },
});
