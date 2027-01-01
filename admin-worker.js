// Admin dashboard Worker.
// Bind DB (D1) and set ADMIN_PASSWORD to a random secret of at least 32 bytes.
//
// NOTE: plan_expires_at is stored as Unix seconds (unixepoch()), matching:
//   UPDATE users SET plan_expires_at =
//     CASE WHEN plan_expires_at > unixepoch() THEN plan_expires_at + <secs>
//          ELSE unixepoch() + <secs> END
//   WHERE lower(email) = lower('<email>');

const ADMIN_COOKIE_NAME = "doomgpt_admin";
const ADMIN_SESSION_SECONDS = 30 * 60;
const enc = new TextEncoder();

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
}

function constantTimeEquals(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = enc.encode(left);
  const b = enc.encode(right);
  let difference = a.length ^ b.length;
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    difference |= (a[index] || 0) ^ (b[index] || 0);
  }
  return difference === 0;
}

function bytesToHex(value) {
  return [...new Uint8Array(value)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function randomHex(byteLength = 16) {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(byteLength)));
}

function base64UrlEncode(value) {
  const bytes = typeof value === "string" ? enc.encode(value) : new Uint8Array(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function base64UrlDecode(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function isSameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

function hasSecureAdminPassword(env) {
  return typeof env.ADMIN_PASSWORD === "string" && enc.encode(env.ADMIN_PASSWORD).length >= 32;
}

function getCookie(request, cookieName) {
  const prefix = `${cookieName}=`;
  for (const part of (request.headers.get("Cookie") || "").split(";")) {
    const value = part.trim();
    if (value.startsWith(prefix)) return value.slice(prefix.length);
  }
  return "";
}

function adminCookie(value, maxAge, secure) {
  return `${ADMIN_COOKIE_NAME}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

async function hashPassword(password, salt) {
  if (typeof password !== "string" || !password) throw new Error("Password missing");
  if (typeof salt !== "string" || !/^(?:[a-f0-9]{2})+$/i.test(salt)) throw new Error("Password salt is invalid");
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const saltBytes = Uint8Array.from(salt.match(/.{2}/g), (part) => parseInt(part, 16));
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: saltBytes, iterations: 100000, hash: "SHA-256" },
    key,
    256,
  );
  return bytesToHex(bits);
}

async function adminSigningKey(env) {
  const secret = env.ADMIN_PASSWORD;
  if (typeof secret !== "string" || enc.encode(secret).length < 32) {
    throw new Error("ADMIN_PASSWORD must be configured as a secret with at least 32 bytes.");
  }
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function createAdminSession(env) {
  const expiresAt = Math.floor(Date.now() / 1000) + ADMIN_SESSION_SECONDS;
  const payload = `${expiresAt}.${crypto.randomUUID()}`;
  const signature = await crypto.subtle.sign("HMAC", await adminSigningKey(env), enc.encode(payload));
  return `${base64UrlEncode(payload)}.${base64UrlEncode(signature)}`;
}

async function checkAdmin(request, env) {
  const signingKey = await adminSigningKey(env);
  try {
    const token = getCookie(request, ADMIN_COOKIE_NAME);
    const [encodedPayload, encodedSignature, extra] = token.split(".");
    if (!encodedPayload || !encodedSignature || extra) return false;
    const payload = new TextDecoder().decode(base64UrlDecode(encodedPayload));
    const expiresAt = Number(payload.split(".", 1)[0]);
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= Math.floor(Date.now() / 1000)) return false;
    return await crypto.subtle.verify(
      "HMAC",
      signingKey,
      base64UrlDecode(encodedSignature),
      enc.encode(payload),
    );
  } catch {
    return false;
  }
}

// Grant N days, matching your CLI exactly:
//   plan_expires_at = CASE WHEN plan_expires_at > unixepoch()
//                          THEN plan_expires_at + secs
//                          ELSE unixepoch() + secs END
async function grantDays(env, email, days) {
  const secs = days * 86400;
  const existing = await env.DB.prepare(
    'SELECT rowid AS id FROM users WHERE lower(email) = lower(?)'
  ).bind(email).first();
  if (!existing) return { ok: false, error: 'no user' };

  await env.DB.prepare(
    `UPDATE users
       SET plan_expires_at = CASE
         WHEN plan_expires_at > unixepoch() THEN plan_expires_at + ?
         ELSE unixepoch() + ?
       END
     WHERE rowid = ?`
  ).bind(secs, secs, existing.id).run();

  const after = await env.DB.prepare(
    'SELECT plan_expires_at FROM users WHERE rowid = ?'
  ).bind(existing.id).first();

  return { ok: true, email, days, plan_expires_at: after.plan_expires_at };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (request.method === 'OPTIONS') return json({ error: 'Not found' }, 404);
    if (request.method !== 'GET' && !isSameOrigin(request)) return json({ error: 'Invalid request origin.' }, 403);

    if (path === '/' && request.method === 'GET')
      return new Response(LOGIN_HTML, { headers: { 'Content-Type': 'text/html;charset=UTF-8' } });
    if (path === '/dashboard' && request.method === 'GET')
      return new Response(DASHBOARD_HTML, { headers: { 'Content-Type': 'text/html;charset=UTF-8' } });

    if (path === '/api/login' && request.method === 'POST') {
      if (!hasSecureAdminPassword(env)) {
        return json({ error: 'Admin access is not configured securely.' }, 503);
      }
      const body = await request.json().catch(() => null);
      const password = typeof body?.password === 'string' ? body.password : '';
      if (!constantTimeEquals(password, env.ADMIN_PASSWORD)) return json({ error: 'Unauthorized' }, 401);
      const token = await createAdminSession(env);
      return json({ ok: true }, 200, {
        'Set-Cookie': adminCookie(token, ADMIN_SESSION_SECONDS, url.protocol === 'https:'),
      });
    }

    if (path === '/api/logout' && request.method === 'POST') {
      return json({ ok: true }, 200, {
        'Set-Cookie': adminCookie('', 0, url.protocol === 'https:'),
      });
    }

    if (path === '/api/validate' && request.method === 'GET') {
      if (!hasSecureAdminPassword(env)) return json({ error: 'Admin access is not configured securely.' }, 503);
      if (!await checkAdmin(request, env)) return json({ error: 'Unauthorized' }, 401);
      return json({ ok: true });
    }

    if (!hasSecureAdminPassword(env)) return json({ error: 'Admin access is not configured securely.' }, 503);
    if (!await checkAdmin(request, env)) {
      return json({ error: 'Unauthorized' }, 401);
    }

    if (path === '/api/users' && request.method === 'GET') {
      const { results } = await env.DB.prepare(
        `SELECT users.id, users.email, users.created_at, users.weekly_credits_used,
                users.weekly_window_started_at, users.bonus_credits, users.plan_expires_at,
                users.is_suspended,
                (SELECT COUNT(*) FROM users referred WHERE referred.referred_by = users.id) AS referral_count
         FROM users ORDER BY users.created_at DESC`
      ).all();
      return json({ users: results || [] });
    }

    if (path === '/api/messages' && request.method === 'GET') {
      const { results } = await env.DB.prepare(
        `SELECT m.id, m.chat_id, u.email, c.title, m.content, m.created_at
         FROM messages m
         JOIN chats c ON c.id = m.chat_id
         JOIN users u ON u.id = c.user_id
         WHERE m.role = 'user'
         ORDER BY m.rowid DESC
         LIMIT 100`
      ).all();
      return json({ messages: results || [] });
    }

    if (path === '/api/conversation' && request.method === 'GET') {
      const id = url.searchParams.get('id');
      if (!id) return json({ error: 'id required' }, 400);
      const anchor = await env.DB.prepare(
        'SELECT chat_id FROM messages WHERE id = ?'
      ).bind(id).first();
      if (!anchor) return json({ error: 'message not found' }, 404);
      const { results } = await env.DB.prepare(
        `SELECT id, role, content, created_at
         FROM messages WHERE chat_id = ? ORDER BY rowid ASC`
      ).bind(anchor.chat_id).all();
      return json({ messages: results || [], anchorId: id });
    }

    if (path === '/api/delete' && request.method === 'DELETE') {
      const body = await request.json();
      const email = String(body.email || '');
      if (!email) return json({ error: 'email required' }, 400);
      const user = await env.DB.prepare('SELECT id FROM users WHERE lower(email) = lower(?)')
        .bind(email).first();
      if (!user) return json({ error: 'no user' }, 404);
      // batch() runs as one transaction: all deletes succeed or none do
      await env.DB.batch([
        env.DB.prepare('DELETE FROM messages WHERE chat_id IN (SELECT id FROM chats WHERE user_id = ?)').bind(user.id),
        env.DB.prepare('DELETE FROM chats WHERE user_id = ?').bind(user.id),
        env.DB.prepare('UPDATE users SET referred_by = NULL WHERE referred_by = ?').bind(user.id),
        env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
      ]);
      return json({ ok: true, deleted: email });
    }

    if (path === '/api/suspension' && request.method === 'POST') {
      const body = await request.json();
      const email = String(body.email || '').trim();
      const suspended = body.suspended;
      if (!email) return json({ error: 'email required' }, 400);
      if (typeof suspended !== 'boolean') return json({ error: 'suspended must be true or false' }, 400);
      const user = await env.DB.prepare('SELECT id FROM users WHERE lower(email) = lower(?)')
        .bind(email).first();
      if (!user) return json({ error: 'no user' }, 404);
      if (suspended) {
        await env.DB.batch([
          env.DB.prepare('UPDATE users SET is_suspended = 1 WHERE id = ?').bind(user.id),
          env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
        ]);
      } else {
        await env.DB.prepare('UPDATE users SET is_suspended = 0 WHERE id = ?')
          .bind(user.id).run();
      }
      return json({ ok: true, email, suspended });
    }

    if (path === '/api/subscribe' && request.method === 'POST') {
      const body = await request.json();
      const email = String(body.email || '');
      const days = Number(body.days || 0);
      if (!email) return json({ error: 'email required' }, 400);
      if (![7, 30].includes(days)) return json({ error: 'days must be 7 or 30' }, 400);
      const result = await grantDays(env, email, days);
      if (!result.ok) return json({ error: result.error }, 404);
      return json(result);
    }

    if (path === '/api/cancel-subscription' && request.method === 'POST') {
      const body = await request.json();
      const email = String(body.email || '');
      if (!email) return json({ error: 'email required' }, 400);
      const user = await env.DB.prepare('SELECT rowid AS id FROM users WHERE lower(email) = lower(?)')
        .bind(email).first();
      if (!user) return json({ error: 'no user' }, 404);
      await env.DB.prepare('UPDATE users SET plan_expires_at = NULL WHERE rowid = ?')
        .bind(user.id).run();
      return json({ ok: true, email });
    }

    if (path === '/api/change-password' && request.method === 'POST') {
      const body = await request.json();
      const email = String(body.email || '');
      const newPassword = String(body.newPassword || '');
      if (!email) return json({ error: 'email required' }, 400);
      if (newPassword.length < 8) return json({ error: 'Minimum 8 characters' }, 400);
      if (newPassword.length > 128) return json({ error: 'Password too long' }, 400);
      const user = await env.DB.prepare('SELECT id FROM users WHERE lower(email) = lower(?)')
        .bind(email).first();
      if (!user) return json({ error: 'no user' }, 404);
      const salt = randomHex(16);
      const hash = await hashPassword(newPassword, salt);
      await env.DB.batch([
        env.DB.prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?')
          .bind(hash, salt, user.id),
        env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
      ]);
      return json({ ok: true, email });
    }

    return json({ error: 'Not found', path }, 404);
  },
};

// ============================================================
// LOGIN PAGE
// ============================================================
const LOGIN_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Sign in · Admin Console</title>
<style>
  :root {
    --bg: #000000; --surface: #0a0a0a; --border: #262626;
    --text: #f5f5f5; --text-muted: #a3a3a3;
    --brand: #e5e5e5; --brand-hover: #ffffff; --danger: #f87171;
    --font: 'Inter', 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body {
    display: flex; align-items: center; justify-content: center; padding: 24px;
    background: var(--bg); color: var(--text); font-family: var(--font);
    -webkit-font-smoothing: antialiased;
  }
  .panel {
    width: 100%; max-width: 380px; background: var(--surface);
    border: 1px solid var(--border); border-radius: 10px; padding: 32px;
    box-shadow: 0 1px 2px rgba(16,24,40,0.04), 0 12px 32px rgba(16,24,40,0.06);
  }
  .brand { display: flex; align-items: center; gap: 10px; margin-bottom: 24px; }
  .brand-mark {
    width: 32px; height: 32px; border-radius: 7px; background: var(--brand); color: black;
    display: flex; align-items: center; justify-content: center;
    font-weight: 700; font-size: 15px; letter-spacing: -0.5px;
  }
  .brand-name { font-size: 14px; font-weight: 600; letter-spacing: -0.1px; }
  .brand-sub { font-size: 11px; color: var(--text-muted); }
  h1 { margin: 0 0 4px; font-size: 18px; font-weight: 600; letter-spacing: -0.2px; }
  .sub { margin: 0 0 22px; color: var(--text-muted); font-size: 13px; }
  label { display: block; font-size: 12px; font-weight: 600; color: var(--text); margin-bottom: 6px; }
  input {
    width: 100%; padding: 10px 12px; background: var(--surface);
    border: 1px solid var(--border); border-radius: 7px; color: var(--text);
    font-size: 13px; font-family: ui-monospace, 'SF Mono', Menlo, monospace;
    transition: border-color .12s, box-shadow .12s;
  }
  input:focus { outline: none; border-color: var(--brand); box-shadow: 0 0 0 3px rgba(255,255,255,0.15); }
  button {
    width: 100%; margin-top: 16px; padding: 10px;
    background: var(--brand); color: black; border: none; border-radius: 7px;
    font-size: 13px; font-weight: 600; cursor: pointer; font-family: var(--font);
    transition: background .12s;
  }
  button:hover { background: var(--brand-hover); }
  button:disabled { opacity: .55; cursor: not-allowed; }
  .err { color: var(--danger); font-size: 12px; min-height: 16px; margin: 12px 0 0; line-height: 1.4; }
  .foot {
    margin-top: 22px; padding-top: 16px; border-top: 1px solid var(--border);
    font-size: 11px; color: var(--text-muted); text-align: center;
  }
</style>
</head>
<body>
  <form class="panel" onsubmit="event.preventDefault(); signIn();">
    <div class="brand">
      <div class="brand-mark">A</div>
      <div>
        <div class="brand-name">Admin Console</div>
        <div class="brand-sub">Internal tooling</div>
      </div>
    </div>
    <h1>Sign in</h1>
    <p class="sub">Enter your access key to continue.</p>
    <label for="key">Access key</label>
    <input id="key" type="password" placeholder="••••••••••••" autofocus autocomplete="off" />
    <button id="btn" type="submit">Continue</button>
    <div class="err" id="err"></div>
    <div class="foot">Authorized personnel only. Sign out when finished.</div>
  </form>
<script>
  async function signIn() {
    const password = document.getElementById('key').value;
    const err = document.getElementById('err');
    const btn = document.getElementById('btn');
    if (!password) { err.textContent = 'Access key is required.'; return; }
    btn.disabled = true; btn.textContent = 'Verifying?'; err.textContent = '';
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) { location.href = '/dashboard'; return; }
      err.textContent = data.error || 'Invalid access key.';
    } catch {
      err.textContent = 'Network error. Please try again.';
    }
    btn.disabled = false; btn.textContent = 'Continue';
  }
</script>
</body>
</html>`;

// ============================================================
// DASHBOARD PAGE
// ============================================================
const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Admin Console</title>
<style>
  :root {
    --bg: #000000; --surface: #0a0a0a; --surface-2: #141414;
    --border: #262626; --border-strong: #404040;
    --text: #f5f5f5; --text-muted: #a3a3a3; --text-subtle: #737373;
    --brand: #e5e5e5; --brand-soft: #1c1c1c; --brand-hover: #ffffff;
    --success: #4ade80; --success-soft: #10281c;
    --warning: #fbbf24; --warning-soft: #2a2109;
    --danger: #f87171; --danger-soft: #2a1614;
    --font: 'Inter', 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    --mono: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
    --radius: 8px;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; background: var(--bg); color: var(--text);
    font-family: var(--font); font-size: 13px; line-height: 1.5;
    -webkit-font-smoothing: antialiased;
  }
  a { color: var(--brand); text-decoration: none; }
  a:hover { text-decoration: underline; }

  .appbar {
    display: flex; align-items: center; justify-content: space-between;
    padding: 0 24px; height: 56px;
    background: var(--surface); border-bottom: 1px solid var(--border);
    position: sticky; top: 0; z-index: 50;
  }
  .appbar-left { display: flex; align-items: center; gap: 24px; }
  .brand { display: flex; align-items: center; gap: 10px; }
  .brand-mark {
    width: 28px; height: 28px; border-radius: 6px; background: var(--brand); color: black;
    display: flex; align-items: center; justify-content: center;
    font-weight: 700; font-size: 13px;
  }
  .brand-name { font-size: 14px; font-weight: 600; letter-spacing: -0.1px; }
  .nav { display: flex; gap: 2px; }
  .nav button {
    background: transparent; border: none; cursor: pointer;
    padding: 8px 12px; border-radius: 6px;
    font-size: 13px; font-weight: 500; color: var(--text-muted);
    font-family: var(--font); transition: background .12s, color .12s;
  }
  .nav button:hover { background: var(--surface-2); color: var(--text); }
  .nav button.active { background: var(--brand-soft); color: var(--brand); font-weight: 600; }
  .appbar-right { display: flex; align-items: center; gap: 12px; }
  .status-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--success); display: inline-block; margin-right: 6px; }
  .status-text { font-size: 12px; color: var(--text-muted); }
  .btn-ghost {
    background: transparent; border: 1px solid var(--border);
    color: var(--text-muted); padding: 6px 12px; border-radius: 6px;
    font-size: 12px; font-weight: 500; cursor: pointer;
    font-family: var(--font); transition: all .12s;
  }
  .btn-ghost:hover { border-color: var(--border-strong); color: var(--text); }

  .main { max-width: 1280px; margin: 0 auto; padding: 24px; }
  .page-head {
    display: flex; align-items: flex-end; justify-content: space-between;
    margin-bottom: 20px; gap: 16px; flex-wrap: wrap;
  }
  .page-title { font-size: 20px; font-weight: 600; letter-spacing: -0.3px; margin: 0; }
  .page-desc { font-size: 13px; color: var(--text-muted); margin: 4px 0 0; }

  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-bottom: 20px; }
  .kpi { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 16px 18px; }
  .kpi-label { font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px; color: var(--text-muted); margin-bottom: 6px; }
  .kpi-value { font-size: 24px; font-weight: 600; letter-spacing: -0.5px; }
  .kpi-sub { font-size: 11px; color: var(--text-subtle); margin-top: 2px; }

  .card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); overflow: hidden; }
  .card-head {
    display: flex; align-items: center; justify-content: space-between;
    padding: 14px 18px; border-bottom: 1px solid var(--border);
  }
  .card-title { font-size: 14px; font-weight: 600; }
  .card-meta { font-size: 12px; color: var(--text-muted); }

  .table-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; }
  thead th {
    text-align: left; font-size: 11px; font-weight: 600;
    text-transform: uppercase; letter-spacing: 0.5px;
    color: var(--text-muted); background: var(--surface-2);
    padding: 10px 18px; border-bottom: 1px solid var(--border); white-space: nowrap;
  }
  tbody td { padding: 12px 18px; border-bottom: 1px solid var(--border); vertical-align: middle; font-size: 13px; }
  tbody tr:last-child td { border-bottom: none; }
  tbody tr:hover { background: var(--surface-2); }
  .num { font-variant-numeric: tabular-nums; }
  .mono { font-family: var(--mono); font-size: 12px; }
  .muted { color: var(--text-muted); }
  .subtle { color: var(--text-subtle); font-size: 12px; }

  .badge {
    display: inline-flex; align-items: center; gap: 5px;
    padding: 2px 8px; border-radius: 12px;
    font-size: 11px; font-weight: 600; line-height: 1.6;
    border: 1px solid transparent;
  }
  .badge::before { content: ''; width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
  .badge-pro { color: var(--success); background: var(--success-soft); }
  .badge-free { color: var(--text-muted); background: var(--surface-2); border-color: var(--border); }
  .badge-active { color: var(--success); background: var(--success-soft); }
  .badge-suspended { color: var(--danger); background: var(--danger-soft); }
  .badge-used { color: var(--warning); background: var(--warning-soft); }
  .badge-avail { color: var(--success); background: var(--success-soft); }
  .badge-role-user { color: var(--brand); background: var(--brand-soft); }
  .badge-role-assistant { color: var(--danger); background: var(--danger-soft); }

  .actions { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
  .btn {
    font-family: var(--font); font-size: 12px; font-weight: 500;
    padding: 5px 10px; border-radius: 6px; cursor: pointer;
    border: 1px solid var(--border); background: var(--surface); color: var(--text);
    transition: all .12s; white-space: nowrap;
  }
  .btn:hover { border-color: var(--border-strong); background: var(--surface-2); }
  .btn:disabled { opacity: .5; cursor: not-allowed; }
  .btn-primary { background: var(--brand); border-color: var(--brand); color: black; }
  .btn-primary:hover { background: var(--brand-hover); border-color: var(--brand-hover); }
  .btn-danger { color: var(--danger); }
  .btn-danger:hover { background: var(--danger-soft); border-color: var(--danger); }

  .feed { display: flex; flex-direction: column; }
  .feed-row { border-bottom: 1px solid var(--border); min-width: 0; }
  .feed-row:last-child { border-bottom: none; }

  .msg-trigger {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto 16px;
    grid-template-areas: "who time chev" "body body chev";
    column-gap: 14px; row-gap: 8px; padding: 14px 18px; align-items: start;
    width: 100%; text-align: left; background: transparent; border: none;
    cursor: pointer; font-family: var(--font); color: inherit;
    transition: background .1s;
  }
  .msg-trigger:hover { background: var(--surface-2); }
  .msg-trigger:focus-visible { outline: 2px solid var(--brand); outline-offset: -2px; }
  .msg-trigger[aria-expanded="true"] { background: var(--brand-soft); }
  .feed-who { grid-area: who; min-width: 0; }
  .chev { grid-area: chev; align-self: center; color: var(--text-subtle); transition: transform .15s; font-size: 12px; }
  .msg-trigger[aria-expanded="true"] .chev { transform: rotate(90deg); color: var(--brand); }

  .feed-email { font-size: 13px; font-weight: 600; color: var(--brand); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .feed-chat { font-size: 11px; color: var(--text-subtle); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .feed-content {
    grid-area: body; min-width: 0; font-size: 13px; color: var(--text);
    white-space: pre-wrap; overflow-wrap: anywhere;
    display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden;
  }
  .feed-content pre { margin: 0; white-space: pre-wrap; font-family: var(--mono); font-size: 12px; }
  .feed-content code { font-family: var(--mono); font-size: 12px; }
  .feed-time { grid-area: time; font-size: 12px; color: var(--text-muted); white-space: nowrap; text-align: right; }

  .thread { padding: 4px 18px 18px 18px; background: var(--surface-2); border-top: 1px solid var(--border); }
  .thread-msg { padding: 12px 0; display: flex; }
  .thread-msg.user { justify-content: flex-start; }
  .thread-msg.assistant { justify-content: flex-end; }
  .thread-bubble {
    max-width: 78%; padding: 10px 14px; border-radius: 10px;
    font-size: 13px; line-height: 1.55;
    white-space: pre-wrap; word-break: break-word;
    border: 1px solid var(--border); background: var(--surface);
  }
  .thread-msg.user .thread-bubble {
    background: var(--brand-soft); border-color: transparent;
    border-left: 3px solid var(--brand);
  }
  .thread-msg.assistant .thread-bubble {
    background: var(--danger-soft); border-color: var(--danger);
    border-right: 3px solid var(--danger); color: var(--text);
  }
  .thread-bubble.anchor { box-shadow: 0 0 0 2px var(--brand); }
  .thread-bubble .meta {
    font-size: 10px; text-transform: uppercase; letter-spacing: .5px;
    color: var(--text-subtle); margin-bottom: 4px; font-weight: 600;
  }
  .thread-msg.user .thread-bubble .meta { color: var(--brand); }
  .thread-msg.assistant .thread-bubble .meta { color: var(--danger); }
  .thread-bubble pre {
    background: var(--surface); border: 1px solid var(--border);
    border-radius: 6px; padding: 10px 12px; overflow-x: auto;
    font-family: var(--mono); font-size: 12px; margin: 6px 0; white-space: pre;
  }
  .thread-bubble code { font-family: var(--mono); font-size: 12px; background: var(--surface); padding: 1px 5px; border-radius: 4px; }
  .thread-loading { padding: 16px 0; color: var(--text-muted); font-size: 12px; }
  .thread-err { padding: 12px 0; color: var(--danger); font-size: 12px; }

  .empty, .loading { padding: 60px 20px; text-align: center; color: var(--text-muted); font-size: 13px; }
  .err-box { padding: 14px 16px; background: var(--danger-soft); border: 1px solid var(--danger); border-radius: var(--radius); color: var(--danger); font-size: 13px; }

  .toast {
    position: fixed; bottom: 20px; right: 20px;
    background: var(--surface); border: 1px solid var(--border);
    border-left: 3px solid var(--success);
    color: var(--text); padding: 12px 18px; border-radius: var(--radius);
    font-size: 13px; font-weight: 500;
    box-shadow: 0 8px 24px rgba(16,24,40,0.12);
    transform: translateY(8px); opacity: 0;
    transition: opacity .2s, transform .2s;
    pointer-events: none; z-index: 1000; max-width: 360px;
  }
  .toast.show { opacity: 1; transform: translateY(0); }
  .toast.error { border-left-color: var(--danger); }

  .modal-backdrop {
    position: fixed; inset: 0; background: rgba(16,24,40,0.5);
    display: none; align-items: center; justify-content: center;
    z-index: 2000; padding: 20px;
  }
  .modal-backdrop.show { display: flex; }
  .modal {
    background: var(--surface); border: 1px solid var(--border);
    border-radius: 10px; padding: 24px; width: 100%; max-width: 420px;
    box-shadow: 0 20px 48px rgba(16,24,40,0.2);
  }
  .modal h2 { margin: 0 0 4px; font-size: 16px; font-weight: 600; }
  .modal .sub { margin: 0 0 18px; font-size: 13px; color: var(--text-muted); }
  .modal label { display: block; font-size: 12px; font-weight: 600; margin-bottom: 6px; }
  .modal input {
    width: 100%; padding: 9px 12px;
    background: var(--surface); border: 1px solid var(--border);
    border-radius: 7px; color: var(--text); font-size: 13px;
    font-family: var(--mono); margin-bottom: 16px;
  }
  .modal input:focus { outline: none; border-color: var(--brand); box-shadow: 0 0 0 3px rgba(255,255,255,0.15); }
  .modal .row { display: flex; gap: 8px; justify-content: flex-end; }
  .modal .row .btn { padding: 7px 14px; }
  .modal .err { color: var(--danger); font-size: 12px; min-height: 16px; margin-bottom: 10px; }

  @media (max-width: 640px) {
    .appbar { padding: 8px 12px; height: auto; flex-wrap: wrap; gap: 8px; }
    .appbar-left { gap: 12px; }
    .brand-name, .status-text { display: none; }
    .main { padding: 16px 12px; }
    .msg-trigger {
      grid-template-columns: minmax(0, 1fr) 16px;
      grid-template-areas: "who chev" "body chev" "time chev";
      padding: 14px 12px;
    }
    .feed-time { text-align: left; font-size: 11px; }
    .thread { padding: 4px 10px 12px; }
    .thread-msg .thread-bubble { max-width: 92%; min-width: 0; }
  }
</style>
</head>
<body>
  <header class="appbar">
    <div class="appbar-left">
      <div class="brand">
        <div class="brand-mark">A</div>
        <div class="brand-name">Admin Console</div>
      </div>
      <nav class="nav">
        <button data-tab="users" class="active" onclick="showTab('users')">Users</button>
        <button data-tab="messages" onclick="showTab('messages')">Activity</button>
      </nav>
    </div>
    <div class="appbar-right">
      <span class="status-text"><span class="status-dot"></span>Operational</span>
      <button class="btn-ghost" onclick="logout()">Sign out</button>
    </div>
  </header>

  <main class="main">
    <div class="page-head">
      <div>
        <h1 class="page-title" id="page-title">Users</h1>
        <p class="page-desc" id="page-desc">Manage accounts, plans, and access.</p>
      </div>
      <div class="card-meta" id="page-meta"></div>
    </div>
    <div id="content"><div class="loading">Loading…</div></div>
  </main>

  <div class="toast" id="toast"></div>

  <div class="modal-backdrop" id="pw-modal" onclick="if(event.target===this)closePwModal()">
    <div class="modal">
      <h2>Change password</h2>
      <p class="sub">Set a new password for <strong id="pw-email"></strong>.</p>
      <div class="err" id="pw-err"></div>
      <label for="pw-input">New password</label>
      <input id="pw-input" type="password" placeholder="At least 8 characters" minlength="8" maxlength="128" autocomplete="new-password" />
      <div class="row">
        <button class="btn" onclick="closePwModal()">Cancel</button>
        <button class="btn btn-primary" id="pw-save" onclick="savePassword()">Update password</button>
      </div>
    </div>
  </div>

<script>
  const H = {};

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }

  // Parse a value that may be an ISO string OR a Unix-epoch number (seconds).
  function toDate(v) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number' || /^\\d+$/.test(String(v))) {
      const n = Number(v);
      // Heuristic: 10-digit numbers are seconds, 13-digit are ms.
      return new Date(n < 1e12 ? n * 1000 : n);
    }
    const d = new Date(v);
    return isNaN(d.getTime()) ? null : d;
  }

  function fmtDate(v) {
    const d = toDate(v);
    if (!d) return '<span class="subtle">—</span>';
    return '<span class="mono">' +
      esc(d.toLocaleDateString(undefined, { year:'numeric', month:'short', day:'numeric' })) +
      ' ' + esc(d.toLocaleTimeString(undefined, { hour:'2-digit', minute:'2-digit' })) +
      '</span>';
  }

  function fmtExpiry(v) {
    const d = toDate(v);
    if (!d) return '<span class="subtle">No plan</span>';
    const diff = d.getTime() - Date.now();
    const dateStr = d.toLocaleDateString(undefined, { year:'numeric', month:'short', day:'numeric' });
    if (diff < 0) return '<span class="mono" style="color:var(--danger)">' + esc(dateStr) + ' · expired</span>';
    const days = Math.ceil(diff / 86400000);
    return '<span class="mono">' + esc(dateStr) + '</span> <span class="subtle">· ' + days + 'd</span>';
  }

  function isActivePlan(v) {
    const d = toDate(v);
    return Boolean(d && d.getTime() > Date.now());
  }

  function renderRich(text) {
    if (!text) return '';
    const parts = String(text).split(/(\`\`\`[\\s\\S]*?\`\`\`)/g);
    return parts.map(part => {
      if (part.startsWith('\`\`\`')) {
        let inner = part.slice(3, -3).replace(/^[a-zA-Z0-9_+\\-]*\\n/, '');
        return '<pre><code>' + esc(inner) + '</code></pre>';
      }
      const sub = part.split(/(\`[^\`]*\`)/g);
      return sub.map(sp => {
        if (sp.startsWith('\`') && sp.endsWith('\`') && sp.length >= 2) {
          return '<code>' + esc(sp.slice(1, -1)) + '</code>';
        }
        return esc(sp);
      }).join('');
    }).join('');
  }

  function logout() {
    fetch('/api/logout', { method: 'POST' }).finally(() => { location.href = '/'; });
  }

  function toast(msg, isError) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.className = 'toast show' + (isError ? ' error' : '');
    setTimeout(() => { t.className = 'toast' + (isError ? ' error' : ''); }, 2800);
  }

  async function api(path, opts) {
    const res = await fetch(path, { ...(opts||{}), headers: { ...(opts?.headers||{}), ...H } });
    if (res.status === 401) { logout(); throw new Error('Session expired'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
    return data;
  }

  async function showTab(name) {
    document.querySelectorAll('.nav button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    const c = document.getElementById('content');
    const title = document.getElementById('page-title');
    const desc = document.getElementById('page-desc');
    const meta = document.getElementById('page-meta');
    meta.textContent = '';
    c.innerHTML = '<div class="loading">Loading…</div>';
    if (name === 'users') {
      title.textContent = 'Users';
      desc.textContent = 'Manage accounts, plans, and access.';
    } else {
      title.textContent = 'Activity';
      desc.textContent = 'Recent user messages. Click a row to see the AI reply.';
    }
    try {
      if (name === 'users') await loadUsers(c);
      else await loadMessages(c);
    } catch (e) {
      c.innerHTML = '<div class="err-box">Failed to load: ' + esc(e.message) + '</div>';
    }
  }

  async function loadUsers(c) {
    const { users } = await api('/api/users');
    document.getElementById('page-meta').textContent = users.length + ' record' + (users.length === 1 ? '' : 's');
    if (!users.length) { c.innerHTML = '<div class="card"><div class="empty">No users yet.</div></div>'; return; }

    const pro = users.filter(u => isActivePlan(u.plan_expires_at)).length;
    const bonusTotal = users.reduce((total, user) => total + Math.max(0, Number(user.bonus_credits) || 0), 0);

    c.innerHTML =
      '<div class="kpis">' +
        '<div class="kpi"><div class="kpi-label">Total users</div><div class="kpi-value num">' + users.length + '</div><div class="kpi-sub">All accounts</div></div>' +
        '<div class="kpi"><div class="kpi-label">Active plans</div><div class="kpi-value num" style="color:var(--success)">' + pro + '</div><div class="kpi-sub">Unexpired</div></div>' +
        '<div class="kpi"><div class="kpi-label">Banked bonus credits</div><div class="kpi-value num">' + bonusTotal + '</div><div class="kpi-sub">Across all accounts</div></div>' +
        '<div class="kpi"><div class="kpi-label">Free tier</div><div class="kpi-value num">' + (users.length - pro) + '</div><div class="kpi-sub">No active plan</div></div>' +
      '</div>' +
      '<div class="card"><div class="table-wrap"><table>' +
        '<thead><tr>' +
          '<th>Email</th><th>Account</th><th>Plan</th><th>Expires</th><th>Credits</th><th>Referrals</th><th>Created</th><th style="text-align:right">Actions</th>' +
        '</tr></thead><tbody>' +
        users.map(u => {
          const e = esc(u.email);
          // Safe JS string inside an HTML attribute
          const arg = esc(JSON.stringify(u.email));
          const pro2 = isActivePlan(u.plan_expires_at);
          const suspended = Number(u.is_suspended) === 1;
          const weeklyStartedAt = Number(u.weekly_window_started_at) || 0;
          const weeklyUsed = weeklyStartedAt > Date.now() / 1000 - 7 * 86400 ? Number(u.weekly_credits_used) || 0 : 0;
          const weeklyRemaining = Math.max(0, 5 - weeklyUsed);
          const bonusCredits = Math.max(0, Number(u.bonus_credits) || 0);
          return '<tr>' +
            '<td><a href="mailto:' + e + '">' + e + '</a></td>' +
            '<td><span class="badge ' + (suspended ? 'badge-suspended">Suspended' : 'badge-active">Active') + '</span></td>' +
            '<td>' + (pro2 ? '<span class="badge badge-pro">Pro</span>' : '<span class="badge badge-free">Free</span>') + '</td>' +
            '<td>' + fmtExpiry(u.plan_expires_at) + '</td>' +
            '<td class="num">' + (pro2 ? 'Unlimited' : weeklyRemaining + ' weekly + ' + bonusCredits + ' bonus') + '</td>' +
            '<td class="num">' + (Number(u.referral_count) || 0) + '</td>' +
            '<td>' + fmtDate(u.created_at) + '</td>' +
            '<td><div class="actions">' +
              '<button class="btn" onclick="grant(' + arg + ',7,this)">+7d</button>' +
              '<button class="btn" onclick="grant(' + arg + ',30,this)">+30d</button>' +
              (pro2 ? '<button class="btn btn-danger" onclick="cancelPlan(' + arg + ')">Cancel plan</button>' : '') +
              '<button class="btn ' + (suspended ? '' : 'btn-danger') + '" onclick="setSuspension(' + arg + ',' + !suspended + ')">' + (suspended ? 'Restore' : 'Suspend') + '</button>' +
              '<button class="btn" onclick="openPwModal(' + arg + ')">Password</button>' +
              '<button class="btn btn-danger" onclick="delUser(' + arg + ')">Delete</button>' +
            '</div></td>' +
          '</tr>';
        }).join('') +
      '</tbody></table></div></div>';
  }

  async function loadMessages(c) {
    const { messages } = await api('/api/messages');
    document.getElementById('page-meta').textContent = messages.length + ' recent questions';
    if (!messages.length) { c.innerHTML = '<div class="card"><div class="empty">No messages yet.</div></div>'; return; }

    c.innerHTML =
      '<div class="card"><div class="feed">' +
      messages.map(m => {
        const id = esc(m.id);
        return '<div class="feed-row">' +
          '<button class="msg-trigger" type="button" aria-expanded="false" data-id="' + id + '" onclick="toggleThread(this)">' +
            '<div class="feed-who">' +
              '<div class="feed-email" title="' + esc(m.email) + '">' + esc(m.email) + '</div>' +
              '<div class="feed-chat" title="' + esc(m.title) + '">' + esc(m.title || 'Untitled chat') + '</div>' +
            '</div>' +
            '<div class="feed-content">' + renderRich(m.content) + '</div>' +
            '<div class="feed-time">' + fmtDate(m.created_at) + '</div>' +
            '<div class="chev">▶</div>' +
          '</button>' +
          '<div class="thread-slot" hidden></div>' +
        '</div>';
      }).join('') +
      '</div></div>';
  }

  async function toggleThread(btn) {
    const slot = btn.nextElementSibling;
    const open = btn.getAttribute('aria-expanded') === 'true';
    if (open) {
      btn.setAttribute('aria-expanded', 'false');
      slot.hidden = true;
      return;
    }
    btn.setAttribute('aria-expanded', 'true');
    slot.hidden = false;

    if (slot.dataset.loaded) return;
    slot.innerHTML = '<div class="thread"><div class="thread-loading">Loading thread…</div></div>';

    try {
      const id = btn.dataset.id;
      const { messages, anchorId } = await api('/api/conversation?id=' + encodeURIComponent(id));
      slot.innerHTML = '<div class="thread">' +
        messages.map(m => {
          const isUser = m.role === 'user';
          const anchor = String(m.id) === anchorId ? ' anchor' : '';
          return '<div class="thread-msg ' + (isUser ? 'user' : 'assistant') + '">' +
            '<div class="thread-bubble' + anchor + '">' +
              '<div class="meta">' + (isUser ? 'User' : 'Assistant') + ' · ' +
                esc(toDate(m.created_at) ? toDate(m.created_at).toLocaleString() : '—') + '</div>' +
              renderRich(m.content) +
            '</div>' +
          '</div>';
        }).join('') +
      '</div>';
      slot.dataset.loaded = '1';
    } catch (e) {
      slot.innerHTML = '<div class="thread"><div class="thread-err">Failed to load thread: ' + esc(e.message) + '</div></div>';
    }
  }

  async function grant(email, days, btn) {
    if (!confirm('Grant ' + days + ' days to ' + email + '?\\nExisting time will be extended, not replaced.')) return;
    if (btn) { btn.disabled = true; btn.textContent = '…'; }
    try {
      const r = await api('/api/subscribe', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, days })
      });
      const when = toDate(r.plan_expires_at);
      toast('Granted ' + days + ' days' + (when ? ' — expires ' + when.toLocaleDateString() : ''));
      showTab('users');
    } catch (e) {
      toast('Failed: ' + e.message, true);
      if (btn) { btn.disabled = false; btn.textContent = '+' + days + 'd'; }
    }
  }

  async function cancelPlan(email) {
    if (!confirm('Cancel the active plan for ' + email + '? Their Pro access will end immediately.')) return;
    try {
      await api('/api/cancel-subscription', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
      });
      toast('Plan cancelled for ' + email);
      showTab('users');
    } catch (e) {
      toast('Cancel failed: ' + e.message, true);
    }
  }

  async function setSuspension(email, suspended) {
    const action = suspended ? 'Suspend' : 'Restore';
    const detail = suspended
      ? 'Sign-in will be blocked and current sessions revoked.'
      : 'The user will be able to sign in again.';
    if (!confirm(action + ' ' + email + '?\\n' + detail)) return;
    try {
      await api('/api/suspension', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, suspended })
      });
      toast(suspended ? 'Suspended ' + email : 'Restored ' + email);
      showTab('users');
    } catch (e) {
      toast(action + ' failed: ' + e.message, true);
    }
  }

  async function delUser(email) {
    if (!confirm('Delete ' + email + '?\\nThis removes the user, their chats, and all messages. Cannot be undone.')) return;
    try {
      await api('/api/delete', {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
      });
      toast('Deleted ' + email);
      showTab('users');
    } catch (e) {
      toast('Delete failed: ' + e.message, true);
    }
  }

  let pwEmail = '';
  function openPwModal(email) {
    pwEmail = email;
    document.getElementById('pw-email').textContent = email;
    document.getElementById('pw-input').value = '';
    document.getElementById('pw-err').textContent = '';
    document.getElementById('pw-modal').classList.add('show');
    setTimeout(() => document.getElementById('pw-input').focus(), 50);
  }
  function closePwModal() {
    document.getElementById('pw-modal').classList.remove('show');
    pwEmail = '';
  }
  async function savePassword() {
    const pw = document.getElementById('pw-input').value;
    const err = document.getElementById('pw-err');
    const btn = document.getElementById('pw-save');
    const email = pwEmail; // keep it: closePwModal() clears pwEmail
    if (!pw || pw.length < 8) { err.textContent = 'Minimum 8 characters.'; return; }
    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      await api('/api/change-password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, newPassword: pw })
      });
      closePwModal();
      toast('Password updated for ' + email);
    } catch (e) {
      err.textContent = e.message;
    } finally {
      btn.disabled = false; btn.textContent = 'Update password';
    }
  }
  document.getElementById('pw-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') savePassword();
    if (e.key === 'Escape') closePwModal();
  });

  showTab('users');
</script>
</body>
</html>`;