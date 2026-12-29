## Keep the catalogue available when the cart cannot be read

The homepage currently returns HTTP 500 if the frontend cannot fetch a shopper’s cart. This change lets people browse the catalogue while the cart service recovers. It hides the item count and shows a temporary warning in the existing header. A successful cart lookup restores the normal header on the next request.

## Incident evidence

**{{alert}}** · `{{incident}}` · Isolated lab `boutique-cart-demo` · Opened `{{started}}`

| Observed at (UTC) | Source | Observation |
| --- | --- | --- |
{{observations}}

`{{query}}`

{{metric}}

The frontend calls `GetCart` to populate the homepage badge. The injected failure, the gRPC error in the frontend log and the failed homepage request point to this lookup as the cause.

## Changes and limits

- **`{{handler}}`** — If the cart lookup fails, log a warning and render products without a cart count. A missing count does not imply an empty cart.
- **`{{test}}`** — Exercise the rendered homepage with an unavailable cart and with two items in a healthy cart.
- **`incidents/{{incident}}.md`** — Save the incident evidence for review.

Cart contents, writes, checkout and currency conversion are unchanged. Cart operations can still fail during an outage. The temporary warning replaces any existing header announcement for the affected request.

## Verification

- [ ] Run `go test ./...` in `src/frontend`, including `TestHomepageCartOutage`.
- [ ] Deploy this build only to the cart lab. Confirm the item count with a populated cart.
- [ ] Apply the isolated cart fault without the HTTP 500 trigger. Check that port 8084 returns 200, the catalogue renders, the warning appears and the badge is hidden.
- [ ] Run `demo-cart recover`. Confirm the count returns for the same shopper and ports 8081 and 8082 remain healthy.

## Rollback

Revert the change and redeploy the previous frontend image. Clear the cart experiment separately. The previous image requires a working cart service to render the homepage.

Base commit · `{{sha}}`
