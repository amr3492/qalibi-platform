# Qalibi Platform (TEST MODE)

One zero-dependency Node.js app that combines:

1. **Template gallery/marketplace** — `/` lists Arabic RTL site templates with previews and provisional prices (`templates.json`).
2. **Store builder** — a merchant registers at `/dashboard` and gets a storefront at `/s/<slug>` with products (digital + physical, file delivery), discounts, orders, and settings.
3. **WhatsApp-order checkout** — every order produces a pre-filled `wa.me` message to the merchant's number.
4. **Manual payment confirmation** — COD (default) or manual transfer (InstaPay/wallet instructions shown to the customer); the merchant marks orders paid in the dashboard; digital downloads unlock only after payment.
5. **Customer CRM** — customers deduped by phone/email, order counts, paid totals, tags, notes, CSV export (formula-escaped).

## Run

```bash
DATA_DIR=/tmp/qalibi-data PORT=3000 node server.js
# open http://127.0.0.1:3000/           (template gallery)
# open http://127.0.0.1:3000/dashboard  (merchant: register a test store)
# open http://127.0.0.1:3000/s/<slug>   (the storefront)
```

Node 22+, no npm install, no environment secrets. Data is one JSON file plus uploaded files under `DATA_DIR`.

## Demo data (test only)

```bash
node seed/seed.js http://127.0.0.1:3000 <demo-password-min-8>
# creates store /s/qalibi-demo with 5 sample products and discount code WELCOME10
```

## Tests

```bash
node tests/api.test.js    # 24 API tests (own server + temp data)
node tests/e2e-cdp.js     # 24 end-to-end tests in real Chrome via CDP, writes shots/*.png
```

e2e covers: register/login through the UI, settings, product + discount creation, storefront RTL, hero, cart, discount, COD default, transfer instructions, order placement, WhatsApp link, English LTR toggle, order tracking, merchant order status, CRM, and horizontal-overflow checks at desktop, 375px and 360px.

## Design

`public/shared.css` implements the Qalibi design brief: green/terracotta/cream palette, Cairo (headings) + IBM Plex Sans Arabic (body) self-hosted in `public/fonts/` (works offline, no CDN), 8pt spacing tokens, logical CSS for RTL, 48px touch targets, visible focus, `prefers-reduced-motion` support, prices as `<bdi>249 ج.م</bdi>` with Western digits.

## Security notes (test mode)

scrypt password hashing, HttpOnly SameSite sessions, rate limits on register/login/orders, security headers (CSP, nosniff, frame, referrer), server-side pricing (client prices ignored), stock checked server-side, downloads gated on paid status, CSV formula escaping, 5MB upload cap.

## Not included (honest list)

See FEATURE_MATRIX.md for the full competitor comparison. Headlines: no custom domains, no online payment gateway, no shipping integrations, no theme editor, no email/SMS notifications, no analytics, no hosting (Amr runs it).
