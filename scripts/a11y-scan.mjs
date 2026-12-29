// Accessibility audit: runs axe-core against the built app (dist/) in a
// headless Chromium — the same engine the online audit tools use.
//
//   npm run build && npm run audit:a11y
//
// Covers the welcome dialog, the chat view and every sidebar page plus the
// two keyboard dialogs (shortcuts, command palette) in light AND dark mode.
// Reports violations (real failures) and incomplete checks (manual review).
// Exits with code 1 when violations are found — the CI job "Accessibility"
// (ci.yml) runs the same command as a regression guard.
//
// Works on macOS and Linux/CI: playwright-core resolves the browser from
// PLAYWRIGHT_BROWSERS_PATH (CI installs chromium-headless-shell) or from the
// default Playwright cache.
//
// Env: A11Y_PORT (default 4178), A11Y_JSON (optional report path).

import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const PORT = Number(process.env.A11Y_PORT || 4178);
const BASE = `http://127.0.0.1:${PORT}`;
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

// Sidebar entries (German UI labels; the app falls back to German without a
// saved language preference)
const PAGES = [
  'Modelle', 'Profile', 'Rollen', 'Gedächtnis', 'Bibliothek', 'Daten', 'Einstellungen',
  'Bilder (Alpha)', 'Hilfe', 'Changelog', 'Roadmap', 'FAQ', 'Lexikon',
  'Kontakt', 'Datenschutz', 'Impressum',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const preview = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
  stdio: 'ignore',
});

let exitCode = 0;
const report = {};
let browser;

try {
  await sleep(3000);
  const axeSource = await readFile('node_modules/axe-core/axe.min.js', 'utf-8');
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-gpu'] });

  const dismissDialogs = async (page) => {
    for (let i = 0; i < 6; i++) {
      if (!(await page.evaluate(() => Boolean(document.querySelector('[role="dialog"]'))))) {return;}
      const texts = ["Alles klar, los geht's!", "Los geht's", 'Starten', 'Verstanden', 'Fertig', 'Schließen', 'Zum Chat springen', 'Überspringen'];
      let clicked = false;
      for (const text of texts) {
        clicked = await page.locator(`[role="dialog"] button:has-text("${text}")`).first()
          .click({ timeout: 800 }).then(() => true).catch(() => false);
        if (clicked) {break;}
      }
      if (!clicked) {await page.keyboard.press('Escape').catch(() => {});}
      await sleep(400);
    }
  };

  for (const scheme of ['light', 'dark']) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: 'de-DE',
      colorScheme: scheme,
    });
    const page = await context.newPage();
    await page.goto(BASE, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {});
    await sleep(3000);

    const views = {};
    const check = async (name) => {
      await page.evaluate((src) => {
        // eslint-disable-next-line no-eval
        if (!window.axe) { eval(src); }
      }, axeSource).catch(() => {});
      const res = await page.evaluate(async (tags) => {
        // eslint-disable-next-line no-undef
        return await axe.run(document, {
          runOnly: { type: 'tag', values: tags },
          resultTypes: ['violations', 'incomplete'],
        });
      }, AXE_TAGS);
      views[name] = {
        violations: res.violations.map((v) => ({
          id: v.id, impact: v.impact, help: v.help,
          nodes: v.nodes.slice(0, 10).map((n) => ({ target: n.target, summary: n.failureSummary })),
          count: v.nodes.length,
        })),
        incomplete: res.incomplete.map((v) => ({ id: v.id, help: v.help, count: v.nodes.length })),
      };
    };

    await check('welcome');
    await dismissDialogs(page);
    await check('chat');

    for (const label of PAGES) {
      const group = page.locator('button[title="Hilfe & Rechtliches"]').first();
      if (await group.isVisible().catch(() => false) && (await group.getAttribute('aria-expanded')) === 'false') {
        await group.click().catch(() => {});
        await sleep(250);
      }
      const item = page.locator(`button[title="${label}"]`).first();
      const clicked = await item.click({ timeout: 5000 }).then(() => true).catch(() => false);
      if (!clicked) {
        // A page that cannot be reached is a finding of its own, never a silent skip
        views[label] = {
          violations: [{ id: 'page-unreachable', impact: 'serious', help: `Seite "${label}" nicht navigierbar`, nodes: [], count: 1 }],
          incomplete: [],
        };
        continue;
      }
      await sleep(800);
      await check(label);
    }

    // keyboard dialogs
    await page.keyboard.press('Escape').catch(() => {});
    await page.locator('button[title="Chat"]').first().click().catch(() => {});
    await sleep(500);
    await page.keyboard.press('?');
    await sleep(600);
    await check('shortcuts-dialog');
    await page.keyboard.press('Escape');
    await sleep(300);
    await page.keyboard.press('Control+k');
    await sleep(600);
    await check('command-palette');
    await page.keyboard.press('Escape');
    await sleep(300);

    // Role picker of a chat (v4.3.55): opened by keyboard, closed with Esc
    const roleChip = page.locator('[data-tour="role-picker"]').first();
    if (await roleChip.isVisible().catch(() => false)) {
      await roleChip.focus();
      await page.keyboard.press('Enter');
      await sleep(600);
      await check('role-picker-dialog');
      await page.keyboard.press('Escape');
      await sleep(300);
    } else {
      views['role-picker-dialog'] = {
        violations: [{ id: 'role-picker-unreachable', impact: 'serious', help: 'Rollen-Auswahl im Chat nicht erreichbar', nodes: [], count: 1 }],
        incomplete: [],
      };
    }

    report[scheme] = views;
    await context.close();
  }
} catch (err) {
  console.error('Audit fehlgeschlagen:', err.message);
  exitCode = 2;
} finally {
  await browser?.close().catch(() => {});
  preview.kill('SIGTERM');
}

if (exitCode !== 2) {
  let violations = 0;
  let manual = 0;
  for (const [scheme, views] of Object.entries(report)) {
    console.log(`\n=== ${scheme === 'light' ? 'HELL' : 'DUNKEL'}-Modus ===`);
    for (const [view, res] of Object.entries(views)) {
      violations += res.violations.length;
      manual += res.incomplete.length;
      if (res.violations.length === 0) {continue;}
      exitCode = 1;
      console.log(`  ${view}: ${res.violations.length} Verstoesse`);
      for (const v of res.violations) {
        console.log(`  VERSTOSS ${v.id} (${v.impact}) - ${v.help}`);
        for (const node of v.nodes.slice(0, 6)) {
          console.log(`    Ziel: ${JSON.stringify(node.target)}`);
          console.log(`    ${String(node.summary || '').replace(/\n/g, ' ').slice(0, 220)}`);
        }
        if (v.count > 6) {console.log(`    ... und ${v.count - 6} weitere`);}
      }
    }
    console.log(`  (${Object.keys(views).length} Ansichten geprueft)`);
  }
  console.log(`\nA11y-Scan: ${violations} Verstoesse, ${manual} manuell zu pruefen (incomplete).`);
  if (process.env.A11Y_JSON) {
    await writeFile(process.env.A11Y_JSON, JSON.stringify(report, null, 1));
  }
}

process.exit(exitCode);
