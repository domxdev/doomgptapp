import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const HOST = "127.0.0.1";
const PORT = Number(process.env.BROWSER_COMPANION_PORT || 4317);
const MAX_PAGE_TEXT_LENGTH = 12000;
const MAX_REQUEST_LENGTH = 4096;
const NAVIGATION_TIMEOUT_MS = 12000;
const HEADLESS = process.env.BROWSER_COMPANION_HEADLESS === "true";
const ACCESS_TOKEN = randomBytes(32).toString("hex");
const ALLOWED_ORIGINS = new Set(
  (process.env.DOOMGPT_ALLOWED_ORIGINS || "http://localhost:5173,http://127.0.0.1:5173")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
);

let browser;
let page;

export function isAllowedLabUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:"
      && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname.toLowerCase())
      && !url.username
      && !url.password;
  } catch {
    return false;
  }
}

export function isAllowedLabRequest(value, allowedOrigin) {
  try {
    return isAllowedLabUrl(value) && new URL(value).origin === allowedOrigin;
  } catch {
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
  if (!page || page.isClosed()) throw new Error("Open a local lab page first.");
  const details = await page.evaluate((maxLength) => ({
    url: window.location.href,
    title: document.title,
    text: (document.body?.innerText || "").slice(0, maxLength),
  }), MAX_PAGE_TEXT_LENGTH);
  return details;
}

async function openLabPage(url) {
  if (!isAllowedLabUrl(url)) {
    const error = new Error("Only HTTP pages on localhost, 127.0.0.1, or ::1 are allowed.");
    error.status = 400;
    throw error;
  }

  const allowedOrigin = new URL(url).origin;
  await closeBrowser();
  browser = await chromium.launch({ headless: HEADLESS });
  const context = await browser.newContext({ serviceWorkers: "block" });
  await context.route("**/*", async (route) => {
    if (!isAllowedLabRequest(route.request().url(), allowedOrigin)) {
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  });
  page = await context.newPage();
  page.setDefaultNavigationTimeout(NAVIGATION_TIMEOUT_MS);
  await page.goto(url, { waitUntil: "domcontentloaded" });
  return readCurrentPage();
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
        sendJson(response, 400, { error: "Enter a valid local lab URL." });
        return;
      }
      sendJson(response, 200, { page: await openLabPage(body.url) });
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
