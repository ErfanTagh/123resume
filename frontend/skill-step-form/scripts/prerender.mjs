/**
 * Post-build prerender step (SEO).
 *
 * Serves the freshly built `dist/` over a tiny static server, opens each public
 * route in headless Chromium, waits for the React app to render, and writes the
 * finished HTML back to `dist/<route>/index.html`. Crawlers then receive full
 * HTML; real users still get the normal SPA (main.tsx hydrates the markup).
 *
 * Uses maintained Puppeteer (bundled Chrome) — no react-snap / ancient Chromium.
 */
import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, extname, dirname } from "node:path";
import puppeteer from "puppeteer";

const DIST = join(process.cwd(), "dist");
const PORT = 45678;

// Public, indexable routes to prerender. Keep in sync with sitemap/robots.
const ROUTES = [
  "/",
  "/templates",
  "/pricing",
  "/about",
  "/careers",
  "/contact",
  "/privacy",
  "/terms",
  "/data-protection",
  "/cookies",
  "/blog",
  "/blog/job-search-international-students-germany",
  "/blog/daily-apply-streak",
  "/blog/edit-resume-with-claude",
];

const MIME = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
};

// Static server: serve real files, fall back to the app shell for SPA routes.
// The shell is the built index.html as read before any route is prerendered:
// dist/index.html becomes the prerendered home page after the first route.
function startServer(shell) {
  return new Promise((resolve) => {
    const server = createServer(async (req, res) => {
      try {
        const urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
        let filePath = join(DIST, urlPath);
        if (!extname(filePath) || !existsSync(filePath)) {
          res.setHeader("Content-Type", "text/html");
          res.end(shell);
          return;
        }
        const body = await readFile(filePath);
        res.setHeader("Content-Type", MIME[extname(filePath)] || "application/octet-stream");
        res.end(body);
      } catch {
        res.statusCode = 500;
        res.end("error");
      }
    });
    server.listen(PORT, () => resolve(server));
  });
}

/**
 * Runs in the page: makes the rendered DOM hydratable, returns the page's HTML.
 *
 * - `{first} {last}` renders as adjacent text nodes, which HTML serializes as
 *   one string; hydration then compares "Alex" with "Alex Martinez" and fails.
 *   React's own server rendering puts an empty comment between them, and
 *   hydration skips it, so do the same.
 * - Stamps #root with the route, so main.tsx hydrates only matching markup
 *   (see src/lib/prerender.ts).
 */
function prepareForHydration(route) {
  const root = document.getElementById("root");
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts = [];
  while (walker.nextNode()) texts.push(walker.currentNode);
  for (const text of texts) {
    if (text.nextSibling && text.nextSibling.nodeType === Node.TEXT_NODE) {
      text.after(document.createComment(" "));
    }
  }
  root.setAttribute("data-prerendered-route", route);
  return document.documentElement.outerHTML;
}

async function run() {
  if (!existsSync(join(DIST, "index.html"))) {
    console.error("[prerender] dist/index.html not found — run vite build first.");
    process.exit(1);
  }

  const server = await startServer(await readFile(join(DIST, "index.html")));
  const browser = await puppeteer.launch({
    headless: "new",
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });

  let failed = 0;
  try {
    for (const route of ROUTES) {
      const page = await browser.newPage();
      try {
        await page.goto(`http://localhost:${PORT}${route}`, {
          waitUntil: "networkidle2",
          timeout: 45000,
        });
        // Give React a beat to finish painting.
        await new Promise((r) => setTimeout(r, 400));
        const html = "<!DOCTYPE html>" + (await page.evaluate(prepareForHydration, route));

        const outDir = route === "/" ? DIST : join(DIST, route);
        await mkdir(outDir, { recursive: true });
        await writeFile(join(outDir, "index.html"), html, "utf8");
        console.log(`[prerender] ✓ ${route}`);
      } catch (err) {
        failed++;
        console.error(`[prerender] ✗ ${route}: ${err.message}`);
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
    server.close();
  }

  if (failed > 0) {
    console.error(`[prerender] ${failed} route(s) failed.`);
    process.exit(1);
  }
  console.log(`[prerender] done — ${ROUTES.length} routes.`);
}

run();
