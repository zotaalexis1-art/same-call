# Same Call — monetization status

Core action: start/join a private two-person browser voice call by exchanging
connection codes; the other participant hears original audio, and typed
messages can be translated where the browser supports it. Free calls
(sample, hosting, joining, typed messages) are unchanged by this work.

## Paid extension implemented (app-side)

**Saved Call Templates** (`saved_templates`): signed-in users with a verified
paid entitlement can save up to 50 reusable {name, language, message}
templates and apply one to a call. Applying only fills the existing language
select and message box — nothing is sent until the user presses Send.

Enforcement is at the backend (`GET/POST /account-api/templates`,
`POST /account-api/templates/delete`): no session → 401, no verified
entitlement → 402, wrong Origin → 403. Rows are keyed by
`(subject, id)`; list/create/delete are account-isolated.

Entitlements live in `access_grants`, fed only by signed Paddle webhooks
(`POST /account-api/paddle-webhook`, HMAC-SHA256 over `ts:rawBody` with the
`Paddle-Signature` header, 300s replay tolerance). Events are deduplicated
by `(provider, event_id)`; older events cannot overwrite newer grants.
Monthly/annual subscriptions grant until the verified billing-period end
(cancel-at-period-end keeps access until that end; paused/past_due revoke).
A completed Lifetime one-time transaction grants permanent access; an
approved full refund revokes it, partial/pending/rejected adjustments do
not, and a chargeback reversal restores it.

Plan matching requires the app subject in `custom_data.subject` plus either
an explicit plan (`monthly`/`annual`/`lifetime`, feature
`saved_templates`) or a configured price ID
(`PADDLE_*_PRICE_ID` env). No prices, currencies or checkout are configured:
`checkoutEnabled` is false everywhere until the owner supplies an approved
Paddle setup. This code never creates Paddle products, keys or prices.

## Owner setup still required before any charging

1. Create the Paddle products/prices yourself (monthly, annual, one-time)
   and set `PADDLE_SAVED_TEMPLATES_MONTHLY_PRICE_ID`,
   `PADDLE_SAVED_TEMPLATES_ANNUAL_PRICE_ID`,
   `PADDLE_SAVED_TEMPLATES_LIFETIME_PRICE_ID` as Worker vars/secrets.
2. Create a Paddle webhook destination for
   `https://same-call.zotaalexis1.workers.dev/account-api/paddle-webhook`
   and set its signing secret as the `PADDLE_WEBHOOK_SECRET` Worker secret.
   Sending checkout `custom_data` must include
   `{subject: <Google subject>, plan: monthly|annual|lifetime,
   feature: "saved_templates"}` (subject matching is by account subject,
   not email).
3. Only then enable a checkout link/button; the UI copy must stop saying
   checkout is unconfigured.

## 18-method assessment for this app

| # | Method | Status | Notes / exact blocker |
|---|--------|--------|-----------------------|
| 1 | Freemium | Implemented (existing, preserved) | Guest 3 tries + signed-in free calls unchanged; only templates are paid. |
| 2 | Monthly subscription | Implemented, inactive | Paddle lifecycle adapter verified locally; blocker: owner-approved price + webhook secret + checkout config. |
| 3 | Annual subscription | Implemented, inactive | Same entitlement as monthly; same blocker. |
| 4 | Lifetime access | Implemented, inactive | One-time Paddle adapter, deduped; same blocker. |
| 5 | Pay-per-use | Not applicable | No per-action billable event; calls are peer-to-peer with no server cost per call to meter. |
| 6 | Credit system | Not applicable | No credit-denominated workflow; do not invent one. |
| 7 | Feature unlocking | Implemented | `saved_templates` enforced in UI and at backend endpoints (401/402/403). |
| 8 | Paid reports | Not applicable | No report output exists in this app. |
| 9 | Usage-based pricing | Not applicable | No metered provider usage; guest counter is an anti-abuse limit, not billing. |
| 10 | Premium exports | Not applicable | No exportable corpus; templates are per-user shortcuts, not an export product. |
| 11 | Banner ads | Waiting on owner/provider | No approved AdSense/Ad Manager placement; a call UI is a poor/permitted-placement risk. Blocker: approved domain + placements. |
| 12 | Interstitial ads | Waiting on owner/provider / not advisable | No approved provider; interrupting call setup would harm the core flow. Blocker: approved provider + permitted breaks. |
| 13 | Rewarded ads | Waiting on owner/provider | Needs Google Ad Manager rewarded approval and a verified reward callback; none exists. |
| 14 | Affiliate marketing | Not applicable | No shopping/merchant workflow in a private calling app. |
| 15 | Lead generation | Not applicable | No agreed recipient or lead workflow; no opt-in surface to justify. |
| 16 | Marketplace commissions | Not applicable | No seller/buyer workflow; no Stripe Connect account. |
| 17 | White labeling | Waiting on owner/provider | No partner agreement or tenant requirement defined. Blocker: signed partner agreement. |
| 18 | API licensing | Waiting on owner/provider | No public API surface or pricing; blocker: owner decision to expose/license an API. |

## Confusing-step fixes included

- Host/join flows now explain the two-code exchange in order (numbered
  invite → reply → Connect), with correct button labels per role.
- Invalid codes keep the user in setup with a retryable error and re-enabled
  Continue button; copy failures tell the user to copy manually.
- Audio-mode toggle now updates its pressed/active state; reset-on-close
  restores mute/speaker labels and states. The language pill is now a
  44px touch target.

## Tests

- `npm test` / `node --test tests` — unit + Worker integration against
  in-memory D1 (17 tests at time of writing).
- `node tests/e2e.cjs` — Playwright phone (390×844) + desktop (1280×800):
  free/sample flows, invalid-code recovery, two-browser real WebRTC call
  with translated message, premium template create/persist/delete, account
  logout. Requires the seeded local premium session described in the test
  file's runner usage (`e2e-premium-token` seeded into local D1).
- Remote staging/live verification is recorded in the PR/report, not here.
