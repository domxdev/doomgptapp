# DoomGPT

DoomGPT is a Cloudflare-hosted ethical cybersecurity learning app. It teaches defensive security and authorized penetration testing, with hands-on guidance limited to systems the learner owns, has permission to assess, or intentionally vulnerable labs. The React interface is served by a Cloudflare Worker, accounts and conversations are stored in D1, and replies come from the configured DoomGPT prompt/response API. The Worker checks prompts and replies with Cloudflare Llama Guard before sending or displaying them. New accounts get five successful AI replies in each rolling 7-day period; each period starts with the first reply. A verified Paystack payment of NGN 12,000 adds 30 days of access.

## Run locally

1. Install Node.js 20 or newer, then run `npm install`.
2. Sign in to Cloudflare with `npx wrangler login`.
3. Apply the local D1 schema with `npx wrangler d1 migrations apply doomgpt-db --local`.
4. Start the full app with `npm run cf:dev` and open the URL Vite prints.

Llama Guard uses your Cloudflare account, including during local development, and may incur usage charges. The chat API is configured in `worker/index.js`: it tries `https://doomgpt-api.domx28718.workers.dev` first, then `https://ai.doomgpt1.workers.dev` if the primary is unavailable. Each endpoint receives `{ "prompt": "..." }` and should return a reply in a `response`, `reply`, `content`, or `message` field.

## Android APK

Install Android Studio with its Android SDK, and install the JDK version required by the generated Gradle project. Deploy the DoomGPT app Worker first; the chat-generation API URL alone does not provide sign-in, D1 history, trial, or Paystack routes. Set `VITE_API_BASE_URL` to the deployed app Worker origin before building, then run `npm run android:apk`. The debug APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`.

## Offline web app

Open DoomGPT online once to cache the app shell and install its service worker. You can then install it from your browser's install option and reopen the dashboard offline after signing in at least once. Offline mode keeps only the last account email on this device to reopen the dashboard; sign-in, chat, billing, and conversation sync still require a connection. Conversation contents and credentials are not stored for offline use.

PowerShell example:

```powershell
$env:VITE_API_BASE_URL = "https://your-doomgpt-worker.workers.dev"
npm run android:apk
```

For local Paystack test payments, create an ignored `.dev.vars` file with `PAYSTACK_SECRET_KEY="sk_test_..."`. Never commit this file or expose the key in frontend code. For production, set the key with `npx wrangler secret put PAYSTACK_SECRET_KEY`. Payments are one-time and grant 30 days; customers renew manually, with no automatic recurring charges. Chat unlocks only after the server verifies the transaction with Paystack.

## Deploy

1. This repository is configured to use the `doomgpt` D1 database in its Cloudflare account. If deploying to another account, create a D1 database and update `database_name` and `database_id` in `wrangler.jsonc`.
2. Apply the schema to the remote database: `npx wrangler d1 migrations apply doomgpt --remote`.
3. Configure `PAYSTACK_SECRET_KEY` with `npx wrangler secret put PAYSTACK_SECRET_KEY`.
4. Deploy with `npm run deploy`.

The Workers AI binding is used for Llama Guard safety checks; no AI API key is needed for that binding. The starter includes email/password accounts, expiring HttpOnly sessions, conversation history, Markdown replies, chat deletion, a server-enforced trial, and Paystack payment verification. Add email verification and rate limiting before opening signups to the public.