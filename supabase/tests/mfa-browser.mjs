import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const resolve = createRequire(import.meta.url).resolve;
const redactions = new Set();
const totpPeriodMs = 30_000;

function localOrigin(value, name) {
  const match = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(value ?? '');
  if (!match || Number(match[1]) > 65_535) throw new Error(`${name} must be an HTTP loopback origin with a port.`);
  return value;
}

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function decodeBase32(encoded) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const result = [];
  let remaining = 0;
  let accumulator = 0;
  for (const char of encoded.replace(/=+$/, '').toUpperCase()) {
    const value = alphabet.indexOf(char);
    assert.ok(value >= 0, 'Expected a Base32 TOTP setup secret');
    accumulator = (accumulator << 5) | value;
    remaining += 5;
    if (remaining >= 8) {
      remaining -= 8;
      result.push((accumulator >> remaining) & 0xff);
    }
  }
  assert.ok(result.length > 0, 'Expected a nonempty TOTP setup secret');
  return Buffer.from(result);
}

function timeCode(secret, now = Date.now()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / totpPeriodMs)));
  const hash = createHmac('sha1', secret).update(counter).digest();
  const offset = hash.at(-1) & 15;
  return String((hash.readUInt32BE(offset) & 0x7fff_ffff) % 1_000_000).padStart(6, '0');
}

function assurance(token) {
  assert.ok(typeof token === 'string' && token.split('.').length === 3, 'Expected a real Auth session');
  redactions.add(token);
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).aal;
}

async function waitForApp(app, origin) {
  for (let attempt = 0; attempt < 40; attempt++) {
    if (app.exitCode !== null) throw new Error('Next.js exited before the MFA test started.');
    try {
      const response = await fetch(`${origin}/yonetim`, { signal: AbortSignal.timeout(500) });
      await response.body?.cancel();
      if (response.ok) return;
    } catch {
      // The local listener can take a moment to become ready.
    }
    await delay(250);
  }
  throw new Error('The local Next.js listener did not become ready.');
}

async function stopApp(app) {
  if (app.exitCode !== null || app.signalCode !== null) return;
  const exit = once(app, 'exit');
  app.kill('SIGTERM');
  await Promise.race([exit, delay(3_000, undefined, { ref: false })]);
  if (app.exitCode === null && app.signalCode === null) app.kill('SIGKILL');
}

async function verifyMfa() {
  const appOrigin = localOrigin(process.env.ETUT_MFA_APP_URL ?? 'http://127.0.0.1:3195', 'ETUT_MFA_APP_URL');
  const authOrigin = localOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL, 'NEXT_PUBLIC_SUPABASE_URL');
  const apiKey = required('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
  const adminEmail = required('ETUT_MFA_ADMIN_EMAIL');
  const learnerEmail = required('ETUT_MFA_LEARNER_EMAIL');
  const password = required('ETUT_MFA_TEST_PASSWORD');
  redactions.add(apiKey);
  redactions.add(password);

  const app = spawn(process.execPath, [resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1',
    '--port', appOrigin.split(':').at(-1)], { stdio: ['ignore', 'inherit', 'inherit'] });
  let browser;

  async function adminAction(action, body, token, status, error) {
    const response = await fetch(`${appOrigin}/api/etut/admin-${action}`, {
      method: 'POST', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      signal: AbortSignal.timeout(5_000),
    });
    assert.equal(response.status, status, `Management API response status for ${action}`);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const payload = await response.json();
    assert.equal(payload.error?.message, error);
    if (error) assert.equal(payload.data, null);
    return payload.data;
  }

  async function signedIn(page, email) {
    const navigation = await page.goto(`${appOrigin}/giris`);
    if (process.env.ETUT_CSP_MODE === 'enforce') {
      const headers = navigation?.headers();
      assert.match(headers?.['content-security-policy'] ?? '', /script-src [^;]*'nonce-[^']+'/);
      assert.equal(headers?.['content-security-policy-report-only'], undefined);
    }
    await page.getByLabel('E-posta', { exact: true }).fill(email);
    await page.getByLabel('Şifre', { exact: true }).fill(password);
    const login = page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.origin === authOrigin && url.pathname === '/auth/v1/token' &&
        url.searchParams.get('grant_type') === 'password' && response.request().method() === 'POST';
    });
    await page.getByRole('button', { name: 'Giriş yap', exact: true }).click();
    const response = await login;
    assert.ok(response.ok(), 'Fixture account signs in through the browser');
    const { access_token: token, user } = await response.json();
    assert.ok(user?.email === email, 'The fixture signed in to the intended account');
    assert.equal(assurance(token), 'aal1');
    await page.waitForURL(`${appOrigin}/salon`);
    await page.goto(`${appOrigin}/yonetim`);
    return { token, userId: user.id };
  }

  async function checkAccountSummary(email, token) {
    const response = await fetch(`${appOrigin}/api/etut/get-account-data`, {
      method: 'POST', body: '{}',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5_000),
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const payload = await response.json();
    assert.ok(payload.data?.email === email, 'Account summaries belong to the authenticated fixture account');
    assert.equal(payload.error, null);
  }

  try {
    await waitForApp(app, appOrigin);
    await adminAction('summary', {}, undefined, 401, 'etut_auth_required');
    browser = await chromium.launch({ executablePath: process.env.ETUT_CHROMIUM_PATH });

    const learner = await browser.newPage();
    learner.setDefaultTimeout(10_000);
    const { token: learnerToken, userId: learnerId } = await signedIn(learner, learnerEmail);
    assert.ok(typeof learnerId === 'string' && learnerId.length === 36, 'Expected the fixture learner ID');
    await checkAccountSummary(learnerEmail, learnerToken);
    const protectedActions = [
      ['summary', {}],
      ['members', { p_search: '', p_offset: 0 }],
      ['log', {}],
      ['set-ban', { p_user_id: learnerId, p_banned: true }],
      ['list-chat-reports', { p_status: 'pending', p_before_created_at: null, p_before_id: null }],
      ['review-chat-report', { p_message_id: learnerId, p_decision: 'no_action' }],
    ];
    const expectDenied = (token, error) => Promise.all(protectedActions.map(([action, body]) =>
      adminAction(action, body, token, 403, error)));
    await learner.getByText('Bu panele yönetici hesabıyla erişebilirsin.').waitFor();
    assert.equal(await learner.getByRole('region', { name: 'Site istatistikleri' }).count(), 0);
    await expectDenied(learnerToken, 'etut_admin_required');
    await learner.close();

    const admin = await browser.newPage({ viewport: { width: 390, height: 844 } });
    admin.setDefaultTimeout(10_000);
    const { token: initialToken } = await signedIn(admin, adminEmail);
    await checkAccountSummary(adminEmail, initialToken);
    await admin.getByRole('heading', { name: 'İki adımlı doğrulama' }).waitFor();
    await expectDenied(initialToken, 'etut_admin_mfa_required');

    async function enroll(buttonName) {
      const enrolling = admin.waitForResponse(response => response.url() === `${authOrigin}/auth/v1/factors` &&
        response.request().method() === 'POST');
      await admin.getByRole('button', { name: buttonName, exact: true }).click();
      const response = await enrolling;
      assert.ok(response.ok(), 'GoTrue completes TOTP enrollment');
      await admin.getByRole('img', { name: 'Doğrulama uygulaması için kurulum QR kodu' }).waitFor();
      await admin.getByText('Kurulum anahtarını göster').click();
      const setupKey = await admin.locator('details code').textContent();
      assert.ok(setupKey, 'The browser shows the setup key');
      redactions.add(setupKey);
      return { id: (await response.json()).id, secret: decodeBase32(setupKey) };
    }

    const abandoned = await enroll('Doğrulamayı kur');
    await admin.reload();
    const pending = await enroll('Kurulumu yeniden başlat');
    assert.ok(typeof pending.id === 'string' && pending.id !== abandoned.id, 'Restart replaces the abandoned setup');

    async function submit(page, code) {
      redactions.add(code);
      const verifying = page.waitForResponse(response => response.url() === `${authOrigin}/auth/v1/factors/${pending.id}/verify` &&
        response.request().method() === 'POST');
      await page.getByLabel('Altı haneli doğrulama kodu').fill(code);
      await page.getByRole('button', { name: 'Doğrula', exact: true }).click();
      return verifying;
    }

    const now = Date.now();
    const liveCodes = [-2, -1, 0, 1, 2].map(offset => timeCode(pending.secret, now + offset * totpPeriodMs));
    const wrongCode = ['000000', '000001', '000002', '000003', '000004', '000005'].find(code => !liveCodes.includes(code));
    const wrong = await submit(admin, wrongCode);
    assert.ok(wrong.status() >= 400 && wrong.status() < 500, 'GoTrue rejects the wrong TOTP');
    assert.equal((await wrong.json()).code, 'mfa_verification_failed');
    const enrollmentAlert = admin.getByRole('region', { name: 'İki adımlı doğrulama' }).getByRole('alert');
    await enrollmentAlert.waitFor();
    assert.match(await enrollmentAlert.innerText(), /Kod doğrulanamadı/);
    await adminAction('summary', {}, initialToken, 403, 'etut_admin_mfa_required');

    const enrolledAt = Date.now();
    const correct = await submit(admin, timeCode(pending.secret, enrolledAt));
    assert.ok(correct.ok(), 'GoTrue verifies the current TOTP');
    const { access_token: elevatedToken } = await correct.json();
    assert.equal(assurance(elevatedToken), 'aal2');
    await admin.getByRole('region', { name: 'Site istatistikleri' }).waitFor();
    await admin.getByRole('region', { name: 'Üye tablosu' }).getByText(learnerEmail, { exact: true }).waitFor();
    let summary = await adminAction('summary', {}, elevatedToken, 200);
    assert.ok(summary?.members >= 2 && summary.bannedMembers === 0);
    for (const banned of [true, false]) {
      await adminAction('set-ban', { p_user_id: learnerId, p_banned: banned }, elevatedToken, 200);
      summary = await adminAction('summary', {}, elevatedToken, 200);
      assert.equal(summary.bannedMembers, Number(banned));
    }

    const freshContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const returningAdmin = await freshContext.newPage();
    returningAdmin.setDefaultTimeout(10_000);
    const { token: freshToken } = await signedIn(returningAdmin, adminEmail);
    await returningAdmin.getByLabel('Altı haneli doğrulama kodu').waitFor();
    assert.equal(await returningAdmin.getByRole('region', { name: 'Site istatistikleri' }).count(), 0);
    assert.equal(await returningAdmin.getByText('Kurulum anahtarını göster').count(), 0);
    await expectDenied(freshToken, 'etut_admin_mfa_required');

    // Wait for the next TOTP period so GoTrue can accept a new code for this factor.
    const nextPeriod = (Math.floor(enrolledAt / totpPeriodMs) + 1) * totpPeriodMs;
    await delay(Math.max(0, nextPeriod + 1_000 - Date.now()));
    const reverified = await submit(returningAdmin, timeCode(pending.secret));
    assert.ok(reverified.ok(), 'GoTrue verifies the registered factor in a fresh session');
    const { access_token: freshElevatedToken } = await reverified.json();
    assert.equal(assurance(freshElevatedToken), 'aal2');
    await returningAdmin.getByRole('region', { name: 'Site istatistikleri' }).waitFor();
    await adminAction('summary', {}, freshElevatedToken, 200);
    await returningAdmin.getByRole('button', { name: 'Bildirimleri aç' }).click();
    const evidence = returningAdmin.getByText('Yerel moderasyon test mesajı', { exact: true });
    await evidence.waitFor();

    const headers = { apikey: apiKey, Authorization: `Bearer ${elevatedToken}` };
    const deletion = await fetch(`${authOrigin}/auth/v1/factors/${pending.id}`, {
      method: 'DELETE', headers, signal: AbortSignal.timeout(5_000),
    });
    assert.ok(deletion.ok, 'GoTrue deletes the fixture TOTP factor');
    const direct = await fetch(`${authOrigin}/rest/v1/rpc/etut_admin_summary`, {
      method: 'POST', body: '{}', headers: { ...headers, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(5_000),
    });
    assert.equal(direct.status, 400, 'PostgREST checks current TOTP factor even for an AAL2 token');
    assert.equal((await direct.json()).message, 'etut_admin_mfa_required');
    await expectDenied(elevatedToken, 'etut_admin_mfa_required');
    await expectDenied(freshElevatedToken, 'etut_admin_mfa_required');
    await returningAdmin.getByRole('button', { name: 'İhlal olarak işaretle ve gizle' }).click();
    const retry = returningAdmin.getByRole('button', { name: 'Tekrar dene', exact: true });
    await retry.waitFor();
    assert.equal(await evidence.count(), 0, 'An authoritative denial removes the loaded report evidence');
    assert.equal(await returningAdmin.getByRole('region', { name: 'Üye tablosu' }).count(), 0);
    await retry.click();
    await returningAdmin.getByRole('heading', { name: 'İki adımlı doğrulama' }).waitFor();
    assert.equal(await evidence.count(), 0);
    await freshContext.close();
    console.log('MFA browser verification passed: role checks, setup recovery, existing factor challenge and removal of revoked admin data.');
  } finally {
    try {
      await browser?.close();
    } finally {
      await stopApp(app);
    }
  }
}

try {
  await verifyMfa();
} catch (error) {
  let message = error instanceof Error ? error.message : String(error);
  for (const value of redactions) message = message.replaceAll(value, '[redacted]');
  console.error(message);
  process.exitCode = 1;
}
