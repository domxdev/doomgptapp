import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const HOST = "127.0.0.1";
const PORT = Number(process.env.BROWSER_COMPANION_PORT || 4317);
const MAX_PAGE_TEXT_LENGTH = 9000;
const MAX_REQUEST_LENGTH = 4096;
const NAVIGATION_TIMEOUT_MS = 12000;
const HEADLESS = process.env.BROWSER_COMPANION_HEADLESS === "true";
const DNS_CACHE_MS = 30000;
const ACCESS_TOKEN = randomBytes(32).toString("hex");
const DNS_CACHE = new Map();
const ALLOWED_ORIGINS = new Set(
  (process.env.DOOMGPT_ALLOWED_ORIGINS || "http://localhost:5173,http://127.0.0.1:5173")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
);

let browser;
let page;

export function isAllowedBrowserUrl(value) {
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
    if (url.protocol !== "https:" || url.username || url.password) return false;
    if (hostname.startsWith("[") || /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || !hostname.includes(".")) return false;
    return !["localhost", "local", "internal", "test", "example", "invalid"]
      .some((suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`));
  } catch {
    return false;
  }
}

export function isAllowedBrowserRequest(value) {
  return isAllowedBrowserUrl(value);
}

function isPublicAddress(address) {
  const version = isIP(address);
  if (version === 4) {
    const [first, second, third] = address.split(".").map(Number);
    return first !== 0
      && first !== 10
      && first !== 127
      && first < 224
      && !(first === 100 && second >= 64 && second <= 127)
      && !(first === 169 && second === 254)
      && !(first === 172 && second >= 16 && second <= 31)
      && !(first === 192 && (second === 0 || second === 168 || (second === 88 && third === 99)))
      && !(first === 198 && (second === 18 || second === 19 || second === 51))
      && !(first === 203 && second === 0 && third === 113);
  }
  if (version !== 6) return false;
  const [firstHex, secondHex] = address.toLowerCase().split(":");
  const first = Number.parseInt(firstHex || "0", 16);
  const second = Number.parseInt(secondHex || "0", 16);
  return first >= 0x2000 && first <= 0x3fff
    && !(first === 0x2001 && second === 0x0db8)
    && first !== 0x2002;
}

async function isPubliclyRoutableUrl(value) {
  if (!isAllowedBrowserRequest(value)) return false;
  const hostname = new URL(value).hostname.toLowerCase().replace(/\.$/, "");
  const cached = DNS_CACHE.get(hostname);
  if (cached && cached.expiresAt > Date.now()) return cached.allowed;
  try {
    const addresses = await lookup(hostname, { all: true, verbatim: true });
    const allowed = addresses.length > 0 && addresses.every(({ address }) => isPublicAddress(address));
    DNS_CACHE.set(hostname, { allowed, expiresAt: Date.now() + DNS_CACHE_MS });
    return allowed;
  } catch {
    DNS_CACHE.set(hostname, { allowed: false, expiresAt: Date.now() + DNS_CACHE_MS });
    return false;
  }
}

function sendJson(response, status, data) {
  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(data));
}

function setCors(request, response) {
  const origin = request.headers.origin;
  if (!origin) return true;
  if (!ALLOWED_ORIGINS.has(origin)) return false;

  response.setHeader("Access-Control-Allow-Origin", origin);
  response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  response.setHeader("Vary", "Origin");
  if (request.headers["access-control-request-private-network"] === "true") {
    response.setHeader("Access-Control-Allow-Private-Network", "true");
  }
  return true;
}

function hasValidToken(request) {
  const authorization = request.headers.authorization || "";
  const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  const expectedBuffer = Buffer.from(ACCESS_TOKEN);
  const suppliedBuffer = Buffer.from(supplied);
  return suppliedBuffer.length === expectedBuffer.length
    && timingSafeEqual(suppliedBuffer, expectedBuffer);
}

async function readJson(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > MAX_REQUEST_LENGTH) {
      const error = new Error("Request body is too large.");
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("Request body must contain valid JSON.");
    error.status = 400;
    throw error;
  }
}

async function closeBrowser() {
  if (browser) await browser.close();
  browser = undefined;
  page = undefined;
}

async function readCurrentPage() {
  if (!page || page.isClosed()) throw new Error("Open a browser page first.");
  const details = await page.evaluate((maxLength) => {
    const sensitive = /password|passcode|credit.?card|card.?number|cvc|cvv|security.?code|one.?time|otp|authenticator|bank|routing|ssn|social.?security|account.?number/i;
    document.querySelectorAll("[data-doomgpt-ref]").forEach((element) => element.removeAttribute("data-doomgpt-ref"));
    const controls = [...document.querySelectorAll(
      'a[href], button, input:not([type="hidden"]), textarea, select, [role="button"], [role="link"]',
    )];
    const elements = controls.filter((element) => {
      const rect = element.getBoundingClientRect();
      const style = window.getComputedStyle(element);
      const type = (element.getAttribute("type") || "").toLowerCase();
      return rect.width > 0
        && rect.height > 0
        && style.visibility !== "hidden"
        && style.display !== "none"
        && !element.disabled
        && !(element.tagName.toLowerCase() === "input" && ["password", "hidden", "file"].includes(type));
    }).slice(0, 60).map((element, index) => {
      const id = String(index + 1);
      element.setAttribute("data-doomgpt-ref", id);
      const tag = element.tagName.toLowerCase();
      const type = (element.getAttribute("type") || "").toLowerCase();
      const label = [
        element.getAttribute("aria-label"),
        element.getAttribute("title"),
        element.getAttribute("placeholder"),
        element.innerText,
      ].find((value) => typeof value === "string" && value.trim()) || "";
      const sensitiveText = [
        element.getAttribute("name"),
        element.id,
        element.getAttribute("autocomplete"),
        element.getAttribute("placeholder"),
        element.getAttribute("aria-label"),
        type,
      ].filter(Boolean).join(" ");
      const fillable = (tag === "textarea"
        || tag === "select"
        || (tag === "input" && ["text", "search", "email", "url", "tel", "number"].includes(type || "text")))
        && !sensitive.test(sensitiveText)
        && !element.readOnly;
      return {
        id,
        tag,
        type,
        label: String(label).trim().replace(/\s+/g, " ").slice(0, 180),
        href: tag === "a" ? element.href.slice(0, 2048) : "",
        fillable,
      };
    });
    return {
      url: window.location.href,
      title: document.title.slice(0, 300),
      text: (document.body?.innerText || "").slice(0, maxLength),
      elements,
    };
  }, MAX_PAGE_TEXT_LENGTH);
  return details;
}

async function openBrowser(url) {
  if (!await isPubliclyRoutableUrl(url)) {
    const error = new Error("Use an HTTPS address that resolves only to public internet addresses.");
    error.status = 400;
    throw error;
  }

  if (!browser || !page || page.isClosed()) {
    await closeBrowser();
    browser = await chromium.launch({ headless: HEADLESS });
    const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: false });
    await context.route("**/*", async (route) => {
      if (!await isPubliclyRoutableUrl(route.request().url())) {
        await route.abort("blockedbyclient");
        return;
      }
      await route.continue();
    });
    page = await context.newPage();
    page.setDefaultNavigationTimeout(NAVIGATION_TIMEOUT_MS);
    const activePage = page;
    context.on("page", (newPage) => {
      if (newPage !== activePage) newPage.close().catch((error) => {
        console.error("Could not close an unexpected browser tab:", error.message);
      });
    });
  }

  await page.goto(url, { waitUntil: "domcontentloaded" });
  return readCurrentPage();
}

async function performBrowserAction(action) {
  if (action.name === "navigate") return openBrowser(action.url);
  if (!page || page.isClosed()) throw new Error("Open a browser page first.");
  if (action.name === "read_page") return readCurrentPage();
  if (!/^\d{1,2}$/.test(String(action.id || ""))) {
    const error = new Error("That page control is no longer available. Ask the agent to inspect the page again.");
    error.status = 400;
    throw error;
  }

  const locator = page.locator(`[data-doomgpt-ref="${action.id}"]`);
  if (await locator.count() !== 1 || !await locator.isVisible() || !await locator.isEnabled()) {
    const error = new Error("That page control changed. Ask the agent to inspect the page again.");
    error.status = 409;
    throw error;
  }
  const details = await locator.evaluate((element) => ({
    tag: element.tagName.toLowerCase(),
    type: (element.getAttribute("type") || "").toLowerCase(),
    name: element.getAttribute("name") || "",
    id: element.id,
    autocomplete: element.getAttribute("autocomplete") || "",
    placeholder: element.getAttribute("placeholder") || "",
    ariaLabel: element.getAttribute("aria-label") || "",
    label: [
      element.getAttribute("aria-label"),
      element.getAttribute("title"),
      element.getAttribute("placeholder"),
      element.innerText,
    ].find((value) => typeof value === "string" && value.trim())?.trim().replace(/\s+/g, " ").slice(0, 180) || "",
    href: element.tagName.toLowerCase() === "a" ? element.href.slice(0, 2048) : "",
    readOnly: element.readOnly,
  }));
  if (details.label !== action.expectedLabel || details.href !== action.expectedHref) {
    const error = new Error("That page control changed after approval was requested. Inspect the page and try again.");
    error.status = 409;
    throw error;
  }
  if (action.name === "click_element") {
    await locator.click({ timeout: 5000 });
    return readCurrentPage();
  }
  if (action.name === "fill_element") {
    const sensitive = /password|passcode|credit.?card|card.?number|cvc|cvv|security.?code|one.?time|otp|authenticator|bank|routing|ssn|social.?security|account.?number/i;
    const isFillable = details.tag === "textarea"
      || details.tag === "select"
      || (details.tag === "input" && ["text", "search", "email", "url", "tel", "number"].includes(details.type || "text"));
    if (!isFillable || details.readOnly
      || sensitive.test([details.name, details.id, details.autocomplete, details.placeholder, details.ariaLabel, details.type].join(" "))) {
      const error = new Error("For safety, DoomGPT cannot fill this field. Enter sensitive details yourself.");
      error.status = 403;
      throw error;
    }
    if (details.tag === "select") {
      await locator.selectOption({ label: action.value }, { timeout: 5000 });
    } else {
      await locator.fill(action.value, { timeout: 5000 });
    }
    return readCurrentPage();
  }

  const error = new Error("Unsupported browser action.");
  error.status = 400;
  throw error;
}

async function handleRequest(request, response) {
  response.setHeader("X-Content-Type-Options", "nosniff");
  if (!setCors(request, response)) {
    sendJson(response, 403, { error: "This app origin is not allowed by the local companion." });
    return;
  }

  if (request.method === "OPTIONS") {
    response.writeHead(204);
    response.end();
    return;
  }

  const url = new URL(request.url, `http://${HOST}:${PORT}`);
  if (url.pathname === "/health" && request.method === "GET") {
    sendJson(response, 200, { ok: true });
    return;
  }

  if (!url.pathname.startsWith("/api/")) {
    sendJson(response, 404, { error: "Not found." });
    return;
  }
  if (!hasValidToken(request)) {
    sendJson(response, 401, { error: "Enter the companion token shown in its terminal." });
    return;
  }

  try {
    if (url.pathname === "/api/open" && request.method === "POST") {
      const body = await readJson(request);
      if (typeof body?.url !== "string" || body.url.length > 2048) {
        sendJson(response, 400, { error: "Enter a valid HTTPS public website URL." });
        return;
      }
      sendJson(response, 200, { page: await openBrowser(body.url) });
      return;
    }

    if (url.pathname === "/api/action" && request.method === "POST") {
      const body = await readJson(request);
      const action = body?.action;
      if (!action || typeof action !== "object" || Array.isArray(action)) {
        sendJson(response, 400, { error: "A browser action is required." });
        return;
      }
      if (action.name === "navigate"
        && (typeof action.url !== "string" || action.url.length > 2048)) {
        sendJson(response, 400, { error: "Enter a valid HTTPS public website URL." });
        return;
      }
      if ((action.name === "click_element" || action.name === "fill_element")
        && (typeof action.id !== "string" || !/^\d{1,2}$/.test(action.id))) {
        sendJson(response, 400, { error: "The selected page control is invalid." });
        return;
      }
      if ((action.name === "click_element" || action.name === "fill_element")
        && (typeof action.expectedLabel !== "string" || action.expectedLabel.length > 180
          || typeof action.expectedHref !== "string" || action.expectedHref.length > 2048)) {
        sendJson(response, 400, { error: "The selected page control snapshot is invalid." });
        return;
      }
      if (action.name === "fill_element"
        && (typeof action.value !== "string" || action.value.length > 500)) {
        sendJson(response, 400, { error: "Text to enter must be 500 characters or fewer." });
        return;
      }
      if (!["navigate", "read_page", "click_element", "fill_element"].includes(action.name)) {
        sendJson(response, 400, { error: "Unsupported browser action." });
        return;
      }
      sendJson(response, 200, { page: await performBrowserAction(action) });
      return;
    }

    if (url.pathname === "/api/page" && request.method === "GET") {
      sendJson(response, 200, { page: await readCurrentPage() });
      return;
    }

    if (url.pathname === "/api/close" && request.method === "POST") {
      await closeBrowser();
      sendJson(response, 200, { ok: true });
      return;
    }

    sendJson(response, 404, { error: "Not found." });
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 502;
    sendJson(response, status, { error: error.message || "The local browser action failed." });
  }
}

export function startCompanion() {
  const server = createServer((request, response) => {
    handleRequest(request, response).catch((error) => {
      console.error("Browser companion request failed:", error);
      if (!response.headersSent) sendJson(response, 500, { error: "The local browser companion failed." });
    });
  });

  server.listen(PORT, HOST, () => {
    console.log(`DoomGPT local browser companion listening on http://${HOST}:${PORT}`);
    console.log(`Allowed app origins: ${[...ALLOWED_ORIGINS].join(", ")}`);
    console.log(`Companion token (keep private): ${ACCESS_TOKEN}`);
  });

  const stop = async () => {
    await closeBrowser();
    server.close();
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  startCompanion();
}
