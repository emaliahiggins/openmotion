# Studio campaigns in the platform

A hosted Motion mount subscribes to `campaigns@1.changed` and reads `campaigns@1.list`.
The platform supplies the selected placements, server time, exclusive end time, countdown
deadline, and destination from the environment's billing links. Standalone Studio supplies
the equivalent Black Friday content directly.

The hosted campaign uses the existing announcement banner, Explore hero and spotlight,
Model Hub pill, and launch popup. Explore hides the announcement while the unfiltered
hero is active. The banner's local-day dismissal and the popup's seen cookie and session
storage retain their production behavior. The platform renders and attributes the Pricing
badge. Motion sends the product placement and entry ID to the platform billing capability
when the visitor opens an offer.

## Verify the hosted window

Build the Motion package with `npm run build:motion` and compose it into an od-platform
checkout containing the Black Friday registry entry. Start the gateway with the Motion
smoke registry and mock backend. Use the Playwright installation from that platform
checkout to install Chromium and run the local test.

```sh
node studio/tests/e2e/hosted-black-friday.mjs \
  --studio-url http://127.0.0.1:18861 \
  --playwright-package-json /absolute/path/to/od-platform/e2e/package.json
```

The test covers signed-out and signed-in visits, mobile and desktop layouts, dismissal across
reload, offer attribution, and expiration in an open page with an injected clock.
