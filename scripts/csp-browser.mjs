import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, rm, symlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { learner, roomName, startFixture, trackTitle, updatedPassword, youtubeOrigin } from './csp-fixture.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
const next = createRequire(import.meta.url).resolve('next/dist/bin/next');
const host = '127.0.0.1';
const policyHeader = 'content-security-policy';
const reportHeader = 'content-security-policy-report-only';

async function localPort() {
  const server = createServer();
  await once(server.listen(0, host), 'listening');
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function startApp(cwd, env, mode, apps) {
  const port = await localPort();
  const origin = 'http://' + host + ':' + port;
  const app = spawn(process.execPath, [next, 'start', '--hostname', host, '--port', String(port)], {
    cwd, env: { ...env, ETUT_CSP_MODE: mode }, stdio: ['ignore', 'inherit', 'inherit'],
  });
  apps.push(app);
  for (let attempt = 0; attempt < 48; attempt++) {
    if (app.exitCode !== null) throw new Error('Local Next.js exited before readiness.');
    try {
      const response = await fetch(origin, { signal: AbortSignal.timeout(500) });
      await response.body?.cancel();
      if (response.ok) return origin;
    } catch {
      // The local listener may still be starting.
    }
    await delay(250);
  }
  throw new Error('Local Next.js did not become ready.');
}

async function stopApp(app) {
  if (app.exitCode !== null || app.signalCode !== null) return;
  const exited = once(app, 'exit');
  app.kill('SIGTERM');
  await Promise.race([exited, delay(3000, undefined, { ref: false })]);
  if (app.exitCode === null && app.signalCode === null) app.kill('SIGKILL');
}

function nonceFrom(policy) {
  const nonce = policy?.match(/script-src 'self' 'nonce-([^']+)' 'strict-dynamic'/)?.[1];
  assert.ok(nonce, 'Expected a per-document script nonce.');
  return nonce;
}

async function checkDocument(origin, path, mode, status) {
  const response = await fetch(origin + path, { signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, status);
  assert.match(response.headers.get('content-type'), /^text\/html\b/);
  assert.match(response.headers.get('cache-control'), /\bno-store\b/);
  const applied = response.headers.get(policyHeader);
  const reporter = response.headers.get(reportHeader);
  const nonce = nonceFrom(mode === 'enforce' ? applied : reporter);
  if (mode === 'enforce') assert.equal(reporter, null);
  else assert.doesNotMatch(applied, /script-src/);
  assert.ok((await response.text()).includes('nonce="' + nonce + '"'));
  return nonce;
}

async function checkHeaders(enforce, report) {
  for (const [origin, mode] of [[enforce, 'enforce'], [report, 'report-only']]) {
    const nonce = await checkDocument(origin, '/', mode, 200);
    assert.notEqual(await checkDocument(origin, '/', mode, 200), nonce);
    await checkDocument(origin, '/giris.html', mode, 404);
    await checkDocument(origin, '/sifremi-unuttum', mode, 200);
    await checkDocument(origin, '/sifre-yenile', mode, 200);
    const asset = await fetch(origin + '/etut-desk.webp');
    assert.equal(asset.status, 200);
    assert.match(asset.headers.get('content-type'), /^image\/webp\b/);
    assert.doesNotMatch(asset.headers.get(policyHeader), /script-src/);
    assert.equal(asset.headers.get(reportHeader), null);
    await asset.body?.cancel();

    const api = await fetch(origin + '/api/etut/list-room-directory', { method: 'POST' });
    assert.equal(api.status, 401);
    assert.doesNotMatch(api.headers.get(policyHeader), /script-src/);
    assert.equal(api.headers.get(reportHeader), null);
    await api.body?.cancel();
  }
}

async function watchPage(page, issues) {
  page.on('pageerror', error => issues.push(error.message));
  await page.exposeFunction('recordEtutPolicyViolation', (directive, disposition) => {
    issues.push(directive + ' (' + disposition + ')');
  });
  await page.addInitScript(() => {
    if (location.hostname !== '127.0.0.1') return;
    document.addEventListener('securitypolicyviolation', event => {
      void window.recordEtutPolicyViolation(event.effectiveDirective, event.disposition);
    });
  });
}

async function signIn(page, origin, password) {
  await page.goto(origin + '/giris');
  await page.getByLabel('E-posta', { exact: true }).fill(learner.email);
  await page.getByLabel('Şifre', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Giriş yap', exact: true }).click();
  await page.waitForURL(origin + '/salon');
}

async function checkPasswordRecovery(browser, origin, fixture) {
  const issues = [];
  const inviteQuery = '?davet=' + 'b'.repeat(48);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(10_000);
  await watchPage(page, issues);
  await page.goto(origin + '/sifremi-unuttum' + inviteQuery);
  await page.getByLabel('E-posta', { exact: true }).fill(learner.email);
  await page.getByRole('button', { name: 'Yenileme bağlantısı gönder', exact: true }).click();
  await page.getByRole('status').getByText('E-postanı kontrol et', { exact: true }).waitFor();
  assert.equal(fixture.counts.recoveries, 1);
  const recoveryUrl = fixture.recoveryUrl();
  assert.ok(recoveryUrl, 'The fixture received the password recovery request.');

  await page.goto(recoveryUrl);
  await page.waitForURL(url =>
    url.origin === origin && url.pathname === '/sifre-yenile' && url.search === inviteQuery && url.hash === '',
  );
  await page.getByLabel('Yeni şifre', { exact: true }).fill(updatedPassword);
  await page.getByLabel('Yeni şifreyi doğrula', { exact: true }).fill(updatedPassword);
  await page.getByRole('button', { name: 'Şifreyi güncelle', exact: true }).click();
  await page.getByRole('status').getByText('Şifren güncellendi', { exact: true }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Salona geç' }).getAttribute('href'), '/salon' + inviteQuery);
  assert.equal(fixture.counts.passwordUpdates, 1);
  await page.close();

  const freshPage = await browser.newPage();
  freshPage.setDefaultTimeout(10_000);
  await watchPage(freshPage, issues);
  await signIn(freshPage, origin, updatedPassword);
  await freshPage.close();
  assert.equal(fixture.counts.logins, 2);
  assert.deepEqual(issues, []);
}

async function checkBrowser(browser, origin, fixture) {
  const issues = [];
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  await watchPage(mobile, issues);
  const document = await mobile.goto(origin);
  const nonce = nonceFrom(document.headers()[policyHeader]);
  const scripts = await mobile.evaluate(() => [...document.scripts].map(script => script.nonce));
  assert.ok(scripts.length > 0 && scripts.every(value => value === nonce));
  mobile.setDefaultTimeout(10_000);
  assert.equal(await mobile.getByRole('link', { name: 'Salona gir' }).getAttribute('href'), '/giris');
  await mobile.getByRole('button', { name: 'Fizik', exact: true }).press('Enter');
  await mobile.getByRole('button', { name: 'B6 sandalyesi', exact: true }).press('Space');
  await mobile.getByRole('button', { name: 'B6 sandalyesi', pressed: true }).waitFor();
  assert.equal(await mobile.locator('.night-ticket strong').textContent(), 'B6');
  assert.equal(await mobile.locator('.night-ticket strong').getAttribute('style'), null);
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await mobile.emulateMedia({ reducedMotion: 'no-preference' });
  await mobile.getByRole('button', { name: 'B7 sandalyesi', exact: true }).click();
  await mobile.locator('.night-ticket strong[style*="transform"]').waitFor();
  await mobile.emulateMedia({ reducedMotion: 'reduce' });
  await mobile.getByRole('link', { name: 'Üye ol', exact: true }).first().click();
  await mobile.getByRole('heading', { name: 'Hesap oluştur' }).waitFor();
  await mobile.getByLabel('Kullanıcı adı').waitFor();
  await mobile.close();

  const page = await browser.newPage({ viewport: { width: 1366, height: 920 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(10_000);
  await watchPage(page, issues);
  let playerRequests = 0;
  await page.route(youtubeOrigin + '/**', route => {
    playerRequests++;
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<title>Yerel test oynatıcısı</title>' });
  });
  await signIn(page, origin, learner.password);
  await page.getByRole('button', { name: 'İlerleme', exact: true }).press('Enter');
  const meter = page.getByRole('progressbar', { name: 'Günlük hedef ilerlemesi' });
  assert.equal(await meter.getAttribute('max'), '60');
  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByRole('button', { name: '50 dk', exact: true }).press('Space');
  await page.getByText('Kaydedersen hedefe 15 dk kalacak.', { exact: true }).waitFor();
  assert.equal(await meter.getAttribute('max'), '60');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByRole('button', { name: 'Hedefi kaydet', exact: true }).press('Enter');
  await page.getByText('Hedef güncellendi.', { exact: true }).waitFor();
  assert.equal(await meter.getAttribute('max'), '50');
  assert.equal(await meter.getAttribute('value'), '35');
  await page.getByRole('button', { name: 'Geri dön', exact: true }).press('Enter');
  await page.setViewportSize({ width: 1366, height: 920 });
  // Exercise both paths with the enforced script policy, including the lazy GSAP chunk.
  await page.getByRole('button', { name: /, A2 sandalyesi$/ }).press('Enter');
  await page.getByRole('button', { name: 'A2 sandalyesine otur' }).waitFor();
  assert.equal(await page.locator('.etut-ticket strong').getAttribute('style'), null);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'A2 sandalyesi', exact: true, pressed: true }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.getByRole('button', { name: 'A1 sandalyesi', exact: true }).press('Space');
  await page.locator('.etut-ticket strong[style*="transform"]').waitFor();
  await page.getByRole('button', { name: 'A1 sandalyesine otur' }).click();
  await page.setViewportSize({ width: 1366, height: 920 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('heading', { name: roomName, level: 1 }).waitFor();
  await page.getByRole('region', { name: 'Masa düzeni' }).waitFor();
  const openPlayer = page.getByRole('button', { name: 'YouTube oynatıcısını aç' });
  await openPlayer.waitFor();
  assert.equal(playerRequests, 0);
  await openPlayer.click();
  const player = page.frameLocator('iframe[title="YouTube oynatıcı · ' + trackTitle + '"]');
  await player.locator('title').waitFor({ state: 'attached' });
  assert.equal(await player.locator('title').textContent(), 'Yerel test oynatıcısı');
  const synchronized = page.waitForResponse(response => response.url().startsWith(youtubeOrigin + '/embed/'));
  await page.getByRole('button', { name: 'Oda müziğine eşitle' }).click();
  assert.ok((await synchronized).ok());
  assert.equal(playerRequests, 2);
  await page.close();
  assert.equal(fixture.counts.logins, 1);
  assert.ok(fixture.counts.realtime > 0, 'The browser reached the Realtime subscription.');
  assert.deepEqual(issues, []);
}

const cwd = await mkdtemp(join(tmpdir(), 'etut-csp-'));
const apps = [];
let fixture;
let browser;
try {
  for (const entry of ['src', 'public', 'package.json', 'package-lock.json', 'next.config.ts', 'postcss.config.mjs', 'tsconfig.json']) {
    await cp(join(project, entry), join(cwd, entry), { recursive: true });
  }
  await symlink(join(project, 'node_modules'), join(cwd, 'node_modules'), 'junction');
  fixture = await startFixture();
  const env = {
    ...process.env, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', VERCEL_ENV: 'production',
    NEXT_PUBLIC_SUPABASE_URL: fixture.origin, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_etut_csp_fixture',
  };
  delete env.VERCEL;
  const build = spawn(process.execPath, [next, 'build', '--webpack'], {
    cwd, env, stdio: 'inherit', signal: AbortSignal.timeout(180_000),
  });
  const [result] = await once(build, 'exit');
  assert.equal(result, 0, 'Local CSP production build failed.');
  const enforce = await startApp(cwd, env, 'enforce', apps);
  const report = await startApp(cwd, env, 'report-only', apps);
  fixture.allowOrigin(enforce);
  await checkHeaders(enforce, report);
  browser = await chromium.launch({ executablePath: process.env.ETUT_CHROMIUM_PATH });
  await checkBrowser(browser, enforce, fixture);
  await checkPasswordRecovery(browser, enforce, fixture);
  console.log('Both CSP modes, HTML and cache headers, browser login, password recovery, room, WebSocket and allowed player verified.');
} finally {
  try {
    await browser?.close();
    await Promise.all(apps.map(stopApp));
    await fixture?.close();
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
