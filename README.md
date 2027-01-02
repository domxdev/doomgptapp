# DoomGPT

DoomGPT is a Cloudflare-hosted cybersecurity learning app. The React interface is served by a Cloudflare Worker, accounts and conversations are stored in D1, and replies come from the configured DoomGPT prompt/response API. New accounts must verify their email with a code before they can sign in or use free credits. Free accounts get five successful AI replies per rolling seven-day period; the period starts with the first reply, and the app shows the next renewal time. Each verified signup through a referral link gives the referrer two banked credits that do not expire. A verified Paystack payment of NGN 12,000 adds 30 days of access. The admin dashboard can suspend accounts, blocking new sign-ins and revoking existing sessions until the account is restored.

## Run locally

1. Install Node.js 22.13 or newer, then run `npm install`.
2. Sign in to Cloudflare with `npx wrangler login`.
3. Apply the local D1 schema with `npx wrangler d1 migrations apply doomgpt --local`.
4. Start the full app with `npm run cf:dev` and open the URL Vite prints.

Choose **Help Agent** or **Code Agent** from the chat header. Help Agent is available to all users and is selected by default. Code Agent is available only while a Pro plan is active. Help Agent uses `https://doomgpt-api.domx28718.workers.dev`; Code Agent uses `https://doomapi.2gpt.workers.dev`. Each has a dedicated system prompt and its API chooses its own model. The chat waits for the selected API to reply; provider quota or configuration errors are shown in the chat.

## Android APK

Install Android Studio with its Android SDK, and install the JDK version required by the generated Gradle project. Deploy the DoomGPT app Worker first; the chat-generation API URL alone does not provide sign-in, D1 history, credits, referrals, or Paystack routes. Set `VITE_API_BASE_URL` to the deployed app Worker origin before building, then run `npm run android:apk`. The debug APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`.

Android reply alerts use Firebase Cloud Messaging (FCM), so configure a Firebase Android app with package name `com.doomgpt.app` and put its `google-services.json` at `android/app/google-services.json` (this file is ignored by Git). Set the Worker secrets `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, and `FCM_PRIVATE_KEY` from a Firebase service account that can send FCM messages; use `npx wrangler secret put <NAME>` for each secret and never commit the service-account key. Apply the D1 migration and deploy the Worker before installing the updated APK. In the app, enable **Reply notifications** in Settings and allow Android's notification permission. Android can then display a system notification while the app is backgrounded or closed; tapping it opens the relevant chat. Foreground alerts use the same Android notification channel.

## Offline web app

Open DoomGPT online once to cache the app shell and install its service worker. You can then install it from your browser's install option and reopen the dashboard offline after signing in at least once. Offline mode keeps only the last account email on this device to reopen the dashboard; sign-in, chat, billing, and conversation sync still require a connection. Conversation contents and credentials are not stored for offline use.

## File attachments

Attach up to five files of any type with the paperclip button in chat. Each file must be 10 MB or smaller, and file context is limited to 40,000 characters per message. Readable text—including code, HTML, and JavaScript—is read in your browser and sent with that reply to the DoomGPT API. Opaque binary files are not uploaded or analyzed; only their filename, MIME type, and size are sent. File contents are not saved to chat history. Scanned PDFs without selectable text may not be readable. Do not attach sensitive files.

## Voice playback

Select **Listen · Orion** under an assistant reply to request MP3 audio from the Orion TTS service. Playback is on demand; the selected reply text is sent to the TTS service and the audio is not saved by DoomGPT.

## Conversation controls

Hold a text-only user message or select **Edit** to change it. Sending the edit replaces that turn and removes later messages; file-attached messages cannot be edited because file contents are not saved. Use **Regenerate** under the latest reply to request a new answer. Rename chats from the history list, and export a conversation as a Markdown file with the download button.

Choose **Light** or **Dark** in Settings to switch the workspace theme. The preference is saved on the current device.

Replies are saved before generation begins, and the chat request stays open until the selected API returns. You can switch chats while a reply is in progress. Android uses FCM for system notifications after the reply finishes, including when DoomGPT is not open, once Firebase and Worker credentials are configured. The installed website continues to use browser notifications and must remain open in a background tab; it does not use FCM.

PowerShell example:

```powershell
$env:VITE_API_BASE_URL = "https://your-doomgpt-worker.workers.dev"
npm run android:apk
```

For local Paystack test payments, create an ignored `.dev.vars` file with `PAYSTACK_SECRET_KEY="sk_test_..."`. Never commit this file or expose the key in frontend code. For production, set the key with `npx wrangler secret put PAYSTACK_SECRET_KEY`. Payments are one-time and grant 30 days; customers renew manually, with no automatic recurring charges. Chat unlocks only after the server verifies the transaction with Paystack.

## Email verification

Signup codes are sent through the Resend Email API, which works from Cloudflare Workers. Create a Resend account, add and verify a sending domain, and choose a sender address on that domain. A verified sender is required for sending signup codes to other people.

For local development, add these values to the ignored `.dev.vars` file:

```dotenv
RESEND_API_KEY="re_..."
RESEND_FROM_EMAIL="verify@your-verified-domain.com"
```

For production, set `RESEND_API_KEY` as a Cloudflare Worker secret. `RESEND_FROM_EMAIL` is configured in `wrangler.jsonc` and must be an address on the domain verified with Resend. Apply pending D1 migrations and deploy the Worker. Verification codes expire after 10 minutes, allow five attempts, and can be resent once per minute. Resending replaces any outstanding code, including codes created before changing the Resend API key.

## Deploy

1. This repository is configured to use the `doomgpt` D1 database in its Cloudflare account. If deploying to another account, create a D1 database and update `database_name` and `database_id` in `wrangler.jsonc`.
2. Apply all pending migrations to the remote database before deploying: `npx wrangler d1 migrations apply doomgpt --remote`.
3. Configure `PAYSTACK_SECRET_KEY`, the three `FCM_*` secrets, and `RESEND_API_KEY` with `npx wrangler secret put <NAME>`. `RESEND_FROM_EMAIL` is set in `wrangler.jsonc`.
4. Deploy with `npm run deploy`.
5. Deploy `admin-worker.js` as a separate Worker, bind `DB` to the same D1 database, and configure `ADMIN_PASSWORD` as a secret with at least 32 bytes.

The starter includes verified email/password accounts, expiring HttpOnly sessions, conversation history, Markdown replies, chat deletion, server-enforced weekly and referral credits, and Paystack payment verification. Configure signup rate limiting and anti-automation checks before opening signups to the public.