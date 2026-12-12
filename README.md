# ALH-GP Game Hosting

Starter website for a game-hosting business. Includes a public landing page, customer registration/login, customer dashboard, admin dashboard, package management, order tracking, and Stripe Checkout (Visa/Mastercard through Stripe).

## Requirements
- Node.js 20+
- A VPS with a supported Linux distribution
- A domain and HTTPS for production
- Stripe account for card payments
- Pterodactyl Panel installed separately if you want real game-server provisioning/control

## Run in GitHub Codespaces
```bash
cp .env.example .env
npm install
npm run dev
```
Open port 3000 from the **Ports** tab.

## First admin
Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env` before the first run. The admin is created automatically. Change the example password before exposing the site to the internet.

## Stripe test payments
1. Create a Stripe account and use your **test** API secret key as `STRIPE_SECRET_KEY`.
2. Set `BASE_URL` to the public HTTPS URL of your app.
3. Create a webhook endpoint at `https://YOUR-DOMAIN/stripe/webhook` for `checkout.session.completed`.
4. Put its signing secret in `STRIPE_WEBHOOK_SECRET`.
5. Use Stripe test card `4242 4242 4242 4242`, any future expiry and any CVC while in test mode.
6. Switch to live keys only after completing Stripe verification and testing.

The application marks an order paid only after a verified Stripe webhook. Do not mark an order paid manually unless you have verified the payment in Stripe.

## Pterodactyl integration
This starter includes fields to record the Pterodactyl server ID and identifier for each order, but it does **not** automatically create or power on game servers. Real provisioning needs your Panel URL, application/client API credentials, node allocations, game-specific Nest/Egg configuration, resource limits and startup variables. Never paste API keys into frontend code or commit them to GitHub. Configure the integration server-side and test with a non-production server first.

## Production checklist
- Use a long random `SESSION_SECRET`.
- Set `NODE_ENV=production` and `BASE_URL=https://your-domain`.
- Put the app behind Nginx/Caddy with HTTPS.
- Keep `.env`, `data/`, database backups and API keys out of Git.
- Use a dedicated non-root Linux user and firewall.
- Configure regular encrypted backups and monitoring.
- Add CSRF protection, email verification, password reset, terms/privacy pages, tax invoices and payment/refund workflows before commercial launch.
- Review local legal, tax and consumer-protection requirements.

## Notes
- Prices are sample EUR monthly prices and can be changed in Admin Panel.
- This is a functional starter, not a finished hosting automation platform. Card payment processing and actual server provisioning depend on external account setup and infrastructure.
