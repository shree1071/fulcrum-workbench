## Keep the catalogue available during a currency outage

A shopper opening the homepage got HTTP 500 because the frontend could not load the list of supported currencies. This change lets shoppers keep browsing at the catalogue’s original USD prices until currency lookup recovers.

| Homepage behavior | Before | With this change |
| --- | --- | --- |
| Currency lookup succeeds | Show converted prices and the currency picker | Same behavior |
| Currency lookup fails | Return HTTP 500 before loading products | Show USD prices, hide the picker and log a warning |
| Lookup succeeds again | Resume normal rendering | Use the shopper’s saved preference on the next request |

## Incident evidence

**{{alert}}** · `{{incident}}` · Local Online Boutique lab · Opened `{{started}}`

| Observed at (UTC) | Source | Observation |
| --- | --- | --- |
{{observations}}

The frontend calls `GetSupportedCurrencies` before loading products. The injected pod failure and the currency lookup error point to that call as the cause of the failed page. A ready frontend replica can still return an error when a downstream call fails.

## What changes

- **`{{handler}}`** — On lookup failure, `homeHandler` reads each product’s `GetPriceUsd()` value directly and skips conversion calls. It leaves the currency cookie intact.
- **`{{test}}`** — `TestHomepageCurrencyOutage` renders the page with a EUR preference under both healthy and unavailable currency responses.
- **`incidents/{{incident}}.md`** — Records the incident and supporting evidence for future investigations.

**Scope and risk.** Shoppers who prefer another currency will temporarily see USD prices. Product details, cart and checkout are unchanged. A conversion error after a successful lookup can still return HTTP 500.

## How to verify

- [ ] From `src/frontend`, run `go test ./...`. The regression test expects the sample shirt at $17.00 during the outage and €14.00 when conversion works.
- [ ] In the local lab, deploy the PR build, choose EUR and load the homepage. Confirm the currency picker works.
- [ ] Repeat the currency pod failure. Check that `GET /` returns 200, products render at their USD prices, the picker is hidden and the frontend logs the lookup warning.
- [ ] Run `demo-real-attack recover` in the lab. Check currency replicas are ready, both storefront forwards return 200 twice, and the same browser shows EUR prices and the picker again.

## Rollback

If prices display incorrectly, revert the frontend change and redeploy the previous image. The previous handler can return HTTP 500 while currency lookup is unavailable. Clear the lab fault separately and verify the catalogue.

Base commit · `{{sha}}`
