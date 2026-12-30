import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { verifyRoundProgress } from './round-progress-browser.mjs';

const resolve = createRequire(import.meta.url).resolve;
const redactions = new Set();
const consumedMessages = new Set();
const fixtureId = randomUUID().replaceAll('-', '').slice(0, 12);
const email = `email-${fixtureId}@example.com`;
const username = `email_${fixtureId}`;
const password = `Signup-A9-${randomUUID()}`;
const newPassword = `Recovery-A9-${randomUUID()}`;
const inviteQuery = '?davet=' + 'b'.repeat(48);
for (const value of [email, username, password, newPassword]) redactions.add(value);

function localOrigin(value, name) {
  const match = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(value ?? '');
  if (!match || Number(match[1]) > 65_535) throw new Error(`${name} must be an HTTP loopback origin with a port.`);
  return value;
}

async function waitForApp(app, origin) {
  for (let attempt = 0; attempt < 48; attempt++) {
    if (app.exitCode !== null) throw new Error('Local Next.js exited before readiness.');
    try {
      const response = await fetch(origin, { signal: AbortSignal.timeout(500) });
      await response.body?.cancel();
      if (response.ok) return;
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

async function mailboxRequest(mailbox, path) {
  const response = await fetch(mailbox + path, { redirect: 'error', signal: AbortSignal.timeout(3000) });
  assert.ok(response.ok, 'The local SMTP inbox is available.');
  return response.json();
}

async function emailLink(mailbox, provider, type, redirect, accountEmail = email) {
  const seen = new Set();
  for (let attempt = 0; attempt < 48; attempt++) {
    const { messages } = await mailboxRequest(mailbox, '/api/v1/messages');
    for (const message of messages ?? []) {
      if (seen.has(message.ID) || consumedMessages.has(message.ID) || !message.To?.some(recipient => recipient.Address === accountEmail)) continue;
      seen.add(message.ID);
      const { HTML } = await mailboxRequest(mailbox, '/api/v1/message/' + encodeURIComponent(message.ID));
      for (const [, href] of (HTML ?? '').matchAll(/\bhref="([^"]+)"/gi)) {
        const link = URL.parse(href.replaceAll('&amp;', '&'));
        if (link?.searchParams.get('type') !== type) continue;
        assert.ok(link.origin === provider && link.pathname === '/verify', 'The message links to the local GoTrue verification endpoint.');
        assert.ok(link.searchParams.get('redirect_to') === redirect, 'The message preserves the application route and invite.');
        const token = link.searchParams.get('token');
        assert.ok(token, 'The verification link contains a provider-issued token.');
        consumedMessages.add(message.ID);
        redactions.add(token);
        redactions.add(link.href);
        return link.href;
      }
    }
    await delay(250);
  }
  throw new Error(`The local inbox did not receive the ${type} message.`);
}

function checkCsp(response) {
  const headers = response?.headers();
  assert.match(headers?.['content-security-policy'] ?? '', /script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
  assert.equal(headers?.['content-security-policy-report-only'], undefined);
}

function waitForCallback(page, app, path) {
  return page.waitForURL(url => url.origin === app && url.pathname === path && url.search === inviteQuery && !url.hash);
}

async function fillSignIn(page, app, accountEmail, secret, query = '') {
  await page.goto(app + '/giris' + query);
  await page.getByLabel('E-posta', { exact: true }).fill(accountEmail);
  await page.getByLabel('Şifre', { exact: true }).fill(secret);
}

async function checkFreshSignIn(page, app, gateway) {
  const userUrl = gateway + '/auth/v1/user';
  const unavailable = route => route.fulfill({ status: 503, json: { message: 'Account lookup unavailable' } });
  await page.route(userUrl, unavailable);
  try {
    await page.goto(app + '/giris');
    await page.getByRole('button', { name: 'E-posta ve şifreyle giriş yap', exact: true }).click();
    await page.getByLabel('E-posta', { exact: true }).fill(email);
    await page.getByLabel('Şifre', { exact: true }).fill(password);
  } finally {
    await page.unroute(userUrl, unavailable);
  }

  const [login] = await Promise.all([
    page.waitForResponse(response => response.url() === gateway + '/auth/v1/token?grant_type=password' &&
      response.request().method() === 'POST'),
    page.getByRole('button', { name: 'Giriş yap', exact: true }).click(),
  ]);
  assert.ok(login.ok(), 'The fresh credentials are authenticated by local GoTrue.');
  await page.waitForURL(app + '/salon');
  await page.getByRole('button', { name: 'Çıkış yap', exact: true }).waitFor();
}

async function checkSignup(browser, app, gateway, mailbox, provider) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(12_000);
  try {
    checkCsp(await page.goto(app + '/uye-ol' + inviteQuery));
    await page.getByLabel('E-posta', { exact: true }).fill(email);
    await page.getByLabel('Şifre', { exact: true }).fill(password);
    await page.getByLabel('Kullanıcı adı', { exact: true }).fill(username);
    await page.getByLabel('Yaş', { exact: true }).fill('18');
    await page.getByRole('checkbox', { name: /aydınlatma metnini okudum/ }).check();
    await page.getByRole('button', { name: 'Hesap oluştur', exact: true }).click();
    await page.getByRole('status').getByText('E-postanı onayla', { exact: true }).waitFor();

    const resend = page.getByRole('button', { name: /Onay e-postasını tekrar iste/ });
    assert.ok(await resend.isDisabled(), 'The first signup message starts a cooldown.');
    await emailLink(mailbox, provider, 'signup', app + '/salon' + inviteQuery);
    await fillSignIn(page, app, email, password, inviteQuery);
    await page.getByRole('button', { name: 'Giriş yap', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Giriş yapmadan önce e-posta adresini doğrula.' }).waitFor();

    assert.ok(await resend.isDisabled(), 'The signup cooldown also applies after navigating to login.');
    await page.getByRole('button', { name: 'Onay e-postasını tekrar iste', exact: true }).waitFor({ timeout: 70_000 });
    const [resendResponse] = await Promise.all([
      page.waitForResponse(response => response.request().method() === 'POST' &&
        response.url().startsWith(gateway + '/auth/v1/resend')),
      resend.click(),
    ]);
    if (!resendResponse.ok()) {
      const { code } = await resendResponse.json();
      const reason = /^[a-z_]{1,50}$/.test(code) ? code : 'unknown';
      throw new Error(`Local signup resend failed (HTTP ${resendResponse.status()}, ${reason}).`);
    }
    await page.getByRole('status').filter({ hasText: 'İstek alındı' }).waitFor();
    assert.ok(await resend.isDisabled(), 'A repeated request is blocked during cooldown.');
    const link = await emailLink(mailbox, provider, 'signup', app + '/salon' + inviteQuery);
    const [userResponse, profileResponse, document] = await Promise.all([
      page.waitForResponse(response => response.url() === gateway + '/auth/v1/user' && response.ok()),
      page.waitForResponse(response => response.url() === app + '/api/etut/get-profile' && response.ok()),
      page.goto(link),
    ]);
    checkCsp(document);
    await waitForCallback(page, app, '/salon');
    const user = await userResponse.json();
    const { data: profile } = await profileResponse.json();
    assert.ok(user.email === email && user.email_confirmed_at, 'GoTrue recognizes the confirmed signup.');
    assert.equal(user.user_metadata?.etut_profile, undefined, 'Confirmation removes the temporary Auth profile metadata.');
    assert.ok(profile?.username === username && profile.age === 18 && profile.noticeVersion, 'The salon loads the confirmed account profile.');
    await page.getByRole('button', { name: 'Çıkış yap', exact: true }).waitFor();
    // Reopening an already used email in a different browser must not sign it in.
    const other = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    other.setDefaultTimeout(12_000);
    try {
      const requests = [];
      other.on('request', request => {
        if (request.method() === 'POST') requests.push(new URL(request.url()).pathname);
      });
      checkCsp(await other.goto(link));
      await other.getByRole('status').getByText('Onay bağlantısı geçersiz', { exact: true }).waitFor();
      assert.ok(other.url() === app + '/giris' + inviteQuery + '&onay=gecersiz', 'Only the invite and fixed notice survive a reused link.');
      assert.equal(await other.getByRole('link', { name: 'Üye ol' }).getAttribute('href'), '/uye-ol' + inviteQuery);
      assert.ok(await other.getByLabel('E-posta', { exact: true }).isEnabled());
      assert.equal(await other.getByRole('button', { name: /Onay e-postasını tekrar iste/ }).count(), 0);
      assert.equal(requests.length, 0, 'A failed confirmation never automatically sends mail or accesses room data.');
      console.log('Reused signup link verified in an isolated browser under enforced CSP.');
    } finally {
      await other.close();
    }
    await checkFreshSignIn(page, app, gateway);
    console.log('Fresh password sign-in verified after a simulated session lookup outage.');
  } finally {
    await page.close();
  }
}

async function openRecoveryLink(page, app, mailbox, provider, accountEmail = email) {
  checkCsp(await page.goto(app + '/sifremi-unuttum' + inviteQuery));
  await page.getByLabel('E-posta', { exact: true }).fill(accountEmail);
  const [response] = await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/auth/v1/recover' && response.request().method() === 'POST'),
    page.getByRole('button', { name: 'Yenileme bağlantısı gönder', exact: true }).click(),
  ]);
  if (!response.ok()) {
    const { code } = await response.json();
    const reason = code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit' ? `, ${code}` : '';
    throw new Error(`The local recovery email request failed (HTTP ${response.status()}${reason}).`);
  }
  await page.getByRole('status').getByText('E-postanı kontrol et', { exact: true }).waitFor();
  const link = await emailLink(mailbox, provider, 'recovery', app + '/sifre-yenile' + inviteQuery, accountEmail);
  checkCsp(await page.goto(link));
  await waitForCallback(page, app, '/sifre-yenile');
}

async function checkRecoveryHistoryRestore(browser, app, gateway, mailbox, provider) {
  const learnerEmail = process.env.ETUT_MFA_LEARNER_EMAIL;
  assert.ok(learnerEmail, 'The local history test account is configured.');
  redactions.add(learnerEmail);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(12_000);
  try {
    await openRecoveryLink(page, app, mailbox, provider, learnerEmail);
    const passwordField = page.getByLabel('Yeni şifre', { exact: true });
    const confirmationField = page.getByLabel('Yeni şifreyi doğrula', { exact: true });
    await passwordField.fill(newPassword);
    await confirmationField.fill(newPassword);

    const userUrl = gateway + '/auth/v1/user';
    const release = Promise.withResolvers();
    const holdUpdate = async route => {
      if (route.request().method() !== 'PUT') return route.fallback();
      await release.promise;
      await route.abort().catch(() => {});
    };
    await page.route(userUrl, holdUpdate);
    try {
      const [request] = await Promise.all([
        page.waitForRequest(request => request.url() === userUrl && request.method() === 'PUT'),
        page.getByRole('button', { name: 'Şifreyi güncelle', exact: true }).click(),
      ]);
      const [failed] = await Promise.all([
        page.waitForEvent('requestfailed', { predicate: failedRequest => failedRequest === request }),
        page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))),
      ]);
      assert.match(failed.failure()?.errorText ?? '', /ERR_ABORTED/, 'Caching the recovery page aborts the pending password update.');
      await Promise.all([
        passwordField.waitFor({ state: 'detached' }),
        confirmationField.waitFor({ state: 'detached' }),
      ]);
    } finally {
      release.resolve();
      await page.unroute(userUrl, holdUpdate);
    }

    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    const requestNewLink = page.getByRole('link', { name: 'Yeni bağlantı iste', exact: true });
    await requestNewLink.waitFor();
    assert.equal(await requestNewLink.getAttribute('href'), '/sifremi-unuttum' + inviteQuery);
    assert.equal(await passwordField.count(), 0, 'Restoring the page does not reopen the password field.');
    assert.equal(await confirmationField.count(), 0, 'Restoring the page does not reopen the confirmation field.');
    assert.equal(await page.getByText('Şifren güncellendi', { exact: true }).count(), 0, 'The aborted password update leaves no success message.');
  } finally {
    await page.close();
  }
}

async function checkRecovery(browser, app, mailbox, provider) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(12_000);
  try {
    await openRecoveryLink(page, app, mailbox, provider);
    await page.getByLabel('Yeni şifre', { exact: true }).fill(newPassword);
    await page.getByLabel('Yeni şifreyi doğrula', { exact: true }).fill(newPassword);
    await page.getByRole('button', { name: 'Şifreyi güncelle', exact: true }).click();
    await page.getByRole('status').getByText('Şifren güncellendi', { exact: true }).waitFor();
    assert.equal(await page.getByRole('link', { name: 'Salona geç' }).getAttribute('href'), '/salon' + inviteQuery);
  } finally {
    await page.close();
  }

  const fresh = await browser.newPage();
  fresh.setDefaultTimeout(12_000);
  try {
    await fillSignIn(fresh, app, email, password);
    await fresh.getByRole('button', { name: 'Giriş yap', exact: true }).click();
    await fresh.getByRole('alert').filter({ hasText: 'E-posta adresi veya şifre yanlış.' }).waitFor();
    await fresh.getByLabel('Şifre', { exact: true }).fill(newPassword);
    await fresh.getByRole('button', { name: 'Giriş yap', exact: true }).click();
    await fresh.waitForURL(app + '/salon');
    await fresh.getByRole('button', { name: 'Çıkış yap', exact: true }).waitFor();
  } finally {
    await fresh.close();
  }
}

async function checkRecoveryAccountSwitch(browser, app, mailbox, provider) {
  const learnerEmail = process.env.ETUT_MFA_LEARNER_EMAIL;
  const learnerPassword = process.env.ETUT_MFA_TEST_PASSWORD;
  assert.ok(learnerEmail && learnerPassword, 'The second local account is configured.');
  redactions.add(learnerEmail);
  redactions.add(learnerPassword);

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  context.setDefaultTimeout(12_000);
  try {
    const recovery = await context.newPage();
    await openRecoveryLink(recovery, app, mailbox, provider);
    const passwordField = recovery.getByLabel('Yeni şifre', { exact: true });
    const requestNewLink = recovery.getByRole('link', { name: 'Yeni bağlantı iste', exact: true });
    await passwordField.waitFor();

    const accountPage = await context.newPage();
    await accountPage.goto(app + '/salon');
    const signOut = accountPage.getByRole('button', { name: 'Çıkış yap', exact: true });
    await signOut.click();
    await requestNewLink.waitFor();
    assert.equal(await passwordField.count(), 0, 'Signing out in another tab closes the recovery form.');

    await fillSignIn(accountPage, app, learnerEmail, learnerPassword);
    const [profileResponse] = await Promise.all([
      accountPage.waitForResponse(response => response.url() === app + '/api/etut/get-profile' && response.ok()),
      accountPage.getByRole('button', { name: 'Giriş yap', exact: true }).click(),
    ]);
    const { data: profile } = await profileResponse.json();
    assert.ok(profile?.username === 'mfa_learner', 'The second local account opens its own profile.');
    await accountPage.waitForURL(app + '/salon');
    await signOut.waitFor();

    await requestNewLink.waitFor();
    assert.equal(await passwordField.count(), 0, 'Signing in to the second account does not reopen the recovery form.');
    assert.equal(await requestNewLink.getAttribute('href'), '/sifremi-unuttum' + inviteQuery);
  } finally {
    await context.close();
  }
}

async function main() {
  assert.equal(process.env.ETUT_CSP_MODE, 'enforce', 'The email test requires enforced CSP.');
  const appOrigin = localOrigin(process.env.ETUT_TEST_AUTH_EMAIL_APP_URL ?? 'http://127.0.0.1:3197', 'ETUT_TEST_AUTH_EMAIL_APP_URL');
  const gateway = localOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL, 'NEXT_PUBLIC_SUPABASE_URL');
  const provider = localOrigin(process.env.ETUT_TEST_AUTH_ORIGIN, 'ETUT_TEST_AUTH_ORIGIN');
  const mailbox = localOrigin(process.env.ETUT_TEST_MAILBOX_URL, 'ETUT_TEST_MAILBOX_URL');
  const app = spawn(process.execPath, [resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1',
    '--port', new URL(appOrigin).port], { stdio: ['ignore', 'inherit', 'inherit'] });
  let browser;
  try {
    await waitForApp(app, appOrigin);
    browser = await chromium.launch({ executablePath: process.env.ETUT_CHROMIUM_PATH });
    if (process.env.ETUT_TEST_PROGRESS === '1') await verifyRoundProgress(browser, appOrigin);
    await checkSignup(browser, appOrigin, gateway, mailbox, provider);
    console.log('Signup email verified with local GoTrue and SMTP under enforced CSP.');
    await checkRecoveryHistoryRestore(browser, appOrigin, gateway, mailbox, provider);
    console.log('Password recovery aborts pending updates and requires a fresh link after cached page events in Chromium.');
    await checkRecovery(browser, appOrigin, mailbox, provider);
    console.log('Password recovery email and fresh sign-in verified under enforced CSP.');
    await checkRecoveryAccountSwitch(browser, appOrigin, mailbox, provider);
    console.log('Password recovery closes on cross-tab account change under enforced CSP.');
  } finally {
    try {
      await browser?.close();
    } finally {
      await stopApp(app);
    }
  }
}

try {
  await main();
} catch (error) {
  let message = error instanceof Error ? error.message : 'The local email verification failed.';
  for (const value of redactions) message = message.replaceAll(value, '[redacted]');
  message = message.replace(/((?:access_token|refresh_token|token|code)=)[^#&\s'"]+/gi, '$1[redacted]');
  console.error(message);
  process.exitCode = 1;
}
