# DoomGPT

DoomGPT is a Cloudflare-hosted cybersecurity learning app. The React interface is served by a Cloudflare Worker, accounts and conversations are stored in D1, and replies come from the configured DoomGPT prompt/response API. Free accounts get 15 successful AI replies per rolling 24-hour period; the period starts with the first reply, and the app shows the next renewal time. A verified Paystack payment of NGN 12,000 adds 30 days of access.

## Run locally

1. Install Node.js 22.13 or newer, then run `npm install`.
2. Sign in to Cloudflare with `npx wrangler login`.
3. Apply the local D1 schema with `npx wrangler d1 migrations apply doomgpt --local`.
4. Start the full app with `npm run cf:dev` and open the URL Vite prints.

Choose **DoomGPT 3.9** or **DoomGPT 5.0** from the selector in the chat header. DoomGPT 3.9 prefers `https://doomgpt-api.domx28718.workers.dev`, and DoomGPT 5.0 prefers `https://ai.doomgpt1.workers.dev`; the selected preference is saved per conversation. Each API gets up to 8 seconds to respond. If the preferred API fails or times out, the other configured API is tried. If both APIs fail, the app uses Cloudflare Workers AI's 3B Granite 4.0 H-Micro (`@cf/ibm-granite/granite-4.0-h-micro`) as the final fallback. Each API receives `{ "prompt": "..." }` and should return a reply in a `response`, `reply`, `content`, or `message` field.

## Android APK

Install Android Studio with its Android SDK, and install the JDK version required by the generated Gradle project. Deploy the DoomGPT app Worker first; the chat-generation API URL alone does not provide sign-in, D1 history, trial, or Paystack routes. Set `VITE_API_BASE_URL` to the deployed app Worker origin before building, then run `npm run android:apk`. The debug APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`.

## Offline web app

Open DoomGPT online once to cache the app shell and install its service worker. You can then install it from your browser's install option and reopen the dashboard offline after signing in at least once. Offline mode keeps only the last account email on this device to reopen the dashboard; sign-in, chat, billing, and conversation sync still require a connection. Conversation contents and credentials are not stored for offline use.

## File attachments

Attach up to five files of any type with the paperclip button in chat. Each file must be 10 MB or smaller, and file context is limited to 40,000 characters per message. Readable text—including code, HTML, and JavaScript—is read in your browser and sent with that reply to the DoomGPT API. Opaque binary files are not uploaded or analyzed; only their filename, MIME type, and size are sent. File contents are not saved to chat history. Scanned PDFs without selectable text may not be readable. Do not attach sensitive files.

## Voice playback

Select **Listen · Orion** under an assistant reply to request MP3 audio from the Orion TTS service. Playback is on demand; the selected reply text is sent to the TTS service and the audio is not saved by DoomGPT.

## Conversation controls

Hold a text-only user message or select **Edit** to change it. Sending the edit replaces that turn and removes later messages; file-attached messages cannot be edited because file contents are not saved. Use **Regenerate** under the latest reply to request a new answer. Rename chats from the history list, and export a conversation as a Markdown file with the download button.

Choose **Light** or **Dark** in Settings to switch the workspace theme. The preference is saved on the current device.

Replies are saved as soon as they are queued and finish in the background, so you can switch chats or reload and return to the conversation while a reply is in progress. The browser asks for notification permission when you send your first message. Allow it to get a browser notification showing a preview of the reply and the DoomGPT logo; you can also enable notifications in Settings. Keep the app open in a background tab for notifications; the current setup does not send push notifications after the browser or app has been fully closed.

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

The starter includes email/password accounts, expiring HttpOnly sessions, conversation history, Markdown replies, chat deletion, a server-enforced trial, and Paystack payment verification. Add email verification and rate limiting before opening signups to the public.