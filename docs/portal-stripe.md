# IPT Brisbane portal payments

Stripe Checkout uses one-time AUD card payments. No subscription or scheduled debit is created. The portal grants seven or fourteen Brisbane calendar days, or one calendar month. The activation day counts as day one. Early renewals start the day after current access ends.

## Setup

1. Use a PostgreSQL-backed staging deployment with isolated data. Set PORTAL_PUBLIC_URL to its HTTPS origin.
2. In Stripe Workbench, add a webhook at the deployment origin followed by `/api/portal/webhook`. Subscribe to `checkout.session.completed` and `checkout.session.expired`. Use the same Stripe mode for the endpoint and the API key.
3. Set STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET as private service variables. Never commit them. The portal creates prices inline and requires no publishable key.
4. In test mode check new purchases, renewal with the existing password, cancelled checkout, and webhook replay. Check Speaking and Full Mock access, saved history and expiry in the admin panel. Verify a blocked user cannot renew.
5. For production use the live keys and endpoint https://swt.up.railway.app/api/portal/webhook. Confirm delivery in Stripe. Do not send real payments as a test.

## Operations

A student who exits Checkout can return to the same Stripe page or wait for the session to expire after 31 minutes. The expiry webhook removes the pending reservation. If a reservation remains, inspect webhook deliveries in Stripe and resend the signed expiry event. A failed payment activation returns HTTP 500 so Stripe can retry. Investigate account changes, email conflicts and blocked accounts before retrying. Match Stripe client_reference_id to portal_orders.id. Never request a second payment while investigating. Refunds and disputes require manual review.

The daily popup is stored per student per browser for the last seven Brisbane dates, including the expiry day. For a week-long plan this includes the first day. Existing accounts without an expiry receive no reminder.
