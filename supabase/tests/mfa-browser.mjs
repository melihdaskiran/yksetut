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

function checkEnforcedCsp(navigation, path) {
  if (process.env.ETUT_CSP_MODE !== 'enforce') return;
  const headers = navigation?.headers();
  assert.match(headers?.['content-security-policy'] ?? '', /script-src [^;]*'nonce-[^']+'/, `Enforced CSP on ${path}`);
  assert.equal(headers?.['content-security-policy-report-only'], undefined, `Report-only CSP is absent on ${path}`);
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

async function verifyRestoredMfaSetup(page, authOrigin) {
  const panel = page.getByRole('region', { name: 'İki adımlı doğrulama' });
  const setup = panel.getByRole('button', { name: 'Doğrulamayı kur', exact: true });
  const factorsUrl = `${authOrigin}/auth/v1/factors`;
  const release = Promise.withResolvers();
  const holdEnrollment = async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    await release.promise;
    await route.abort().catch(() => {});
  };
  await page.route(factorsUrl, holdEnrollment);

  try {
    const [request] = await Promise.all([
      page.waitForRequest(request => request.url() === factorsUrl && request.method() === 'POST'),
      setup.click(),
    ]);
    await panel.getByRole('button', { name: 'Hazırlanıyor…', exact: true }).waitFor();
    const [failed] = await Promise.all([
      page.waitForEvent('requestfailed', { predicate: failedRequest => failedRequest === request }),
      page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))),
    ]);
    assert.match(failed.failure()?.errorText ?? '', /ERR_ABORTED/, 'Caching the page aborts pending MFA enrollment');
    await panel.waitFor({ state: 'detached' });
  } finally {
    release.resolve();
    await page.unroute(factorsUrl, holdEnrollment);
  }

  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await setup.waitFor();
  assert.ok(await setup.isEnabled(), 'The restored administrator can start MFA enrollment again');
  assert.equal(await panel.getByText('Kurulum anahtarını göster').count(), 0, 'The restored panel contains no prior setup key');
  assert.equal(await panel.getByRole('alert').count(), 0, 'The aborted request leaves no error in the restored panel');
  console.log('Verified pending MFA enrollment cancellation and a fresh setup panel on cached page events in Chromium.');
}

async function verifyRestoredAdminDashboard(page, appOrigin, learnerEmail) {
  const member = page.getByRole('region', { name: 'Üye tablosu' }).getByText(learnerEmail, { exact: true });
  await member.waitFor();

  const membersUrl = `${appOrigin}/api/etut/admin-members`;
  const membersCaptured = Promise.withResolvers();
  const releaseMembers = Promise.withResolvers();
  await page.route(membersUrl, async route => {
    try {
      const response = await route.fetch({ timeout: 5_000, maxRedirects: 0 });
      membersCaptured.resolve({ request: route.request(), response });
      await releaseMembers.promise;
    } catch (error) {
      membersCaptured.reject(error);
    } finally {
      await route.abort().catch(() => {});
    }
  }, { times: 1 });

  try {
    const [{ request, response }] = await Promise.all([
      Promise.race([membersCaptured.promise, delay(10_000, undefined, { ref: false }).then(() => {
        throw new Error('The pending administrator member request was not captured.');
      })]),
      page.getByRole('button', { name: 'Yenile', exact: true }).click(),
    ]);
    assert.equal(request.method(), 'POST', 'The member list is requested through the administrator API');
    assert.ok(response.ok(), 'An authorized member list response is in flight');
    assert.ok((await response.json()).data?.members?.some(row => row.email === learnerEmail),
      'The held response contains the private fixture member');

    const [failed] = await Promise.all([
      page.waitForEvent('requestfailed', { predicate: failedRequest => failedRequest === request }),
      page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))),
    ]);
    assert.match(failed.failure()?.errorText ?? '', /ERR_ABORTED/, 'Caching the page aborts the pending member list request');
  } finally {
    releaseMembers.resolve();
  }

  await member.waitFor({ state: 'detached' });

  const roleUrl = `${appOrigin}/api/etut/is-admin`;
  const resumeRole = Promise.withResolvers();
  const holdRole = async route => {
    await resumeRole.promise;
    await route.continue();
  };
  await page.route(roleUrl, holdRole);
  try {
    await Promise.all([
      page.waitForRequest(roleUrl),
      page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))),
    ]);
    assert.equal(await member.count(), 0, 'A restored administrator page hides prior member data until its new role check completes');
    assert.equal(await page.getByRole('button', { name: 'Bildirimleri aç' }).count(), 0);
    const authorized = page.waitForResponse(response => response.url() === roleUrl && response.ok());
    resumeRole.resolve();
    const response = await authorized;
    assert.equal((await response.json()).data, true, 'The restored session still has the administrator role');
    await member.waitFor();
  } finally {
    resumeRole.resolve();
    await page.unroute(roleUrl, holdRole);
  }
  console.log('Verified pending administrator member request cancellation, dashboard cleanup and fresh authorization on cached page events in Chromium.');
}

async function verifyAdminOutageRetry(page, appOrigin, learnerEmail) {
  const member = page.getByRole('region', { name: 'Üye tablosu' }).getByText(learnerEmail, { exact: true });
  const refresh = page.getByRole('button', { name: 'Yenile', exact: true });
  await member.waitFor();
  await page.route(`${appOrigin}/api/etut/admin-summary`, route => route.fulfill({
    status: 503,
    json: { data: null, error: { message: 'etut_api_unavailable' } },
  }), { times: 1 });

  await refresh.click();
  await page.getByRole('alert').filter({ hasText: 'Site istatistikleri yüklenemedi.' }).waitFor();
  await member.waitFor({ state: 'detached' });
  await refresh.click();
  await member.waitFor();
  console.log('Verified that a temporary admin request outage hides members and allows a successful authorized retry.');
}

async function signOutOfSalon(page) {
  // Local sign-out is broadcast before GoTrue finishes revoking the session.
  const [response] = await Promise.all([
    page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === '/auth/v1/logout' && url.searchParams.get('scope') === 'local' &&
        response.request().method() === 'POST';
    }),
    page.getByRole('button', { name: 'Çıkış yap', exact: true }).click(),
    page.getByRole('banner').getByRole('link', { name: 'Giriş yap', exact: true }).waitFor(),
  ]);
  assert.ok(response.ok(), 'GoTrue confirms the local sign-out before the next login');
}

async function verifyCrossTabAccountExport(browser, appOrigin, signedIn, adminEmail, learnerEmail) {
  const context = await browser.newContext({ acceptDownloads: true });
  try {
    const sessionPage = await context.newPage();
    const exportPage = await context.newPage();
    for (const page of [sessionPage, exportPage]) page.setDefaultTimeout(10_000);

    await signedIn(sessionPage, adminEmail);
    await exportPage.goto(`${appOrigin}/gizlilik#hesap-verileri`);
    const section = exportPage.getByRole('region', { name: 'Hesap verisi özeti' });
    const downloadButton = section.getByRole('button', { name: 'Verilerimi indir' });
    const downloads = [];
    exportPage.on('download', download => downloads.push(download));

    const accountDataUrl = `${appOrigin}/api/etut/get-account-data`;
    const upstreamExport = Promise.withResolvers();
    const releaseExport = Promise.withResolvers();
    let canceled = false;
    await exportPage.route(accountDataUrl, async route => {
      try {
        const response = await route.fetch({ timeout: 5_000 });
        upstreamExport.resolve(response);
        await releaseExport.promise;
        if (!canceled) await route.fulfill({ response });
      } catch (error) {
        upstreamExport.reject(error);
      }
    }, { times: 1 });

    try {
      const [response] = await Promise.all([
        Promise.race([upstreamExport.promise, delay(10_000, undefined, { ref: false }).then(() => {
          throw new Error('The fixture account export request was not captured.');
        })]),
        downloadButton.click(),
      ]);
      assert.ok(response.ok(), 'The first account has a valid export response in flight');
      assert.ok((await response.json()).data?.email === adminEmail, 'The pending export contains the first account only');
      await section.getByText('Hesap verileri hazırlanıyor…').waitFor();

      const [failed] = await Promise.all([
        exportPage.waitForEvent('requestfailed', { predicate: request => request.url() === accountDataUrl }),
        signOutOfSalon(sessionPage),
        section.getByRole('link', { name: 'Giriş yap', exact: true }).waitFor(),
      ]);
      assert.match(failed.failure()?.errorText ?? '', /ERR_ABORTED/, 'Cross-tab sign-out aborts the pending export');
      canceled = true;
      assert.equal(downloads.length, 0, 'Sign-out prevents the old account download');
    } finally {
      releaseExport.resolve();
    }

    await signedIn(sessionPage, learnerEmail);
    const [download] = await Promise.all([exportPage.waitForEvent('download'), downloadButton.click()]);
    assert.equal(download.suggestedFilename(), 'etut-hesap-verileri.json');
    const stream = await download.createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    const content = Buffer.concat(chunks).toString('utf8');
    const summary = JSON.parse(content);
    assert.ok(summary.email === learnerEmail && summary.profile?.username === 'mfa_learner',
      'The new session downloads only its own fixture account and profile');
    assert.ok(!content.includes(adminEmail) && !content.includes('mfa_admin'), 'The old account is absent from the download');
    assert.equal(downloads.length, 1, 'Only the new account creates a download in the original tab');
    console.log('Account export browser verification passed: cross-tab sign-out cancels old data and the new session downloads its own summary.');
  } finally {
    await context.close();
  }
}

async function verifyCrossTabProgress(browser, appOrigin, signedIn, adminEmail, learnerEmail) {
  const context = await browser.newContext();
  context.setDefaultTimeout(10_000);
  try {
    const sessionPage = await context.newPage();
    const progressPage = await context.newPage();
    const openProgress = progressPage.getByRole('button', { name: 'İlerleme', exact: true });
    const progress = progressPage.getByRole('main', { name: 'İlerleme', exact: true });
    const goal = progress.getByRole('spinbutton', { name: 'Günlük hedef (dk)', exact: true });

    async function signBackIn(email, username) {
      const [profile] = await Promise.all([
        progressPage.waitForResponse(`${appOrigin}/api/etut/get-profile`),
        signedIn(sessionPage, email),
      ]);
      assert.ok(profile.ok(), 'The existing tab refreshes its profile after sign-in');
      assert.equal((await profile.json()).data?.username, username, 'The existing tab loads the new session profile');
      await openProgress.waitFor();
    }

    async function signOut() {
      await signOutOfSalon(sessionPage);
      await progressPage.getByRole('banner').getByRole('link', { name: 'Giriş yap', exact: true }).waitFor();
      assert.equal(await progress.count(), 0, 'Cross-tab sign-out removes the progress view and its goal form');
    }

    await signedIn(sessionPage, adminEmail);
    checkEnforcedCsp(await progressPage.goto(`${appOrigin}/salon`), '/salon');
    await openProgress.click();
    await goal.fill('83');
    await progress.getByRole('button', { name: 'Hedefi kaydet', exact: true }).click();
    await progress.getByText('Hedef güncellendi.', { exact: true }).waitFor();
    assert.equal(await goal.inputValue(), '83');
    await goal.fill('97');

    const progressUrl = `${appOrigin}/api/etut/get-progress`;
    const upstreamProgress = Promise.withResolvers();
    const releaseProgress = Promise.withResolvers();
    let canceled = false;
    await progressPage.route(progressUrl, async route => {
      try {
        const response = await route.fetch({ timeout: 5_000 });
        upstreamProgress.resolve(response);
        await releaseProgress.promise;
        if (!canceled) await route.fulfill({ response });
      } catch (error) {
        upstreamProgress.reject(error);
      }
    }, { times: 1 });

    try {
      const [response] = await Promise.all([
        Promise.race([upstreamProgress.promise, delay(10_000, undefined, { ref: false }).then(() => {
          throw new Error('The fixture progress request was not captured.');
        })]),
        progress.getByRole('button', { name: 'Yenile', exact: true }).click(),
      ]);
      assert.ok(response.ok(), 'The first account has a valid progress response in flight');
      assert.equal((await response.json()).data?.targetMinutes, 83, 'The pending response contains the saved fixture goal');

      const [failed] = await Promise.all([
        progressPage.waitForEvent('requestfailed', { predicate: request => request.url() === progressUrl }),
        signOut(),
      ]);
      canceled = true;
      assert.match(failed.failure()?.errorText ?? '', /ERR_ABORTED/, 'Cross-tab sign-out aborts the pending progress read');
    } finally {
      releaseProgress.resolve();
    }

    await signBackIn(adminEmail, 'mfa_admin');
    assert.equal(await progress.count(), 0, 'Signing back into the same account leaves the previous progress view closed');
    await openProgress.click();
    await goal.waitFor();
    assert.equal(await goal.inputValue(), '83', 'Explicitly reopening progress shows the saved goal without the old draft');

    await signOut();
    await signBackIn(learnerEmail, 'mfa_learner');
    await openProgress.click();
    await goal.waitFor();
    assert.equal(await goal.inputValue(), '60', 'The second account sees its own default goal');
    console.log('Personal progress browser verification passed: cross-tab sign-out aborts a pending read and each account opens its own goal.');
  } finally {
    await context.close();
  }
}

async function verifyMfa() {
  const appOrigin = localOrigin(process.env.ETUT_MFA_APP_URL ?? 'http://127.0.0.1:3195', 'ETUT_MFA_APP_URL');
  const authOrigin = localOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL, 'NEXT_PUBLIC_SUPABASE_URL');
  const apiKey = required('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
  const adminEmail = required('ETUT_MFA_ADMIN_EMAIL');
  const learnerEmail = required('ETUT_MFA_LEARNER_EMAIL');
  const password = required('ETUT_MFA_TEST_PASSWORD');
  const moderationRoomId = required('ETUT_MFA_MODERATION_ROOM_ID');
  const reviewedMessage = 'Yerel inceleme test mesajı';
  const pendingMessage = 'Yerel moderasyon test mesajı';
  redactions.add(apiKey);
  redactions.add(password);
  redactions.add(adminEmail);
  redactions.add(learnerEmail);

  const app = spawn(process.execPath, [resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1',
    '--port', appOrigin.split(':').at(-1)], { stdio: ['ignore', 'inherit', 'inherit'] });
  let browser;

  async function appAction(action, body, token, status, error) {
    const response = await fetch(`${appOrigin}/api/etut/${action}`, {
      method: 'POST', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      signal: AbortSignal.timeout(5_000),
    });
    assert.equal(response.status, status, `ETÜT API response status for ${action}`);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const payload = await response.json();
    assert.equal(payload.error?.message, error);
    if (error) assert.equal(payload.data, null);
    return payload.data;
  }

  function adminAction(action, body, token, status, error) {
    return appAction(`admin-${action}`, body, token, status, error);
  }

  async function verifyReportConfirmation(salon, chat, message) {
    const reportUrl = `${appOrigin}/api/etut/report-message`;
    const requests = [];
    salon.on('request', request => {
      if (request.url() === reportUrl) requests.push(request.postDataJSON());
    });
    const item = chat.getByRole('listitem').filter({ hasText: message.body });
    const report = item.getByRole('button', { name: /mesajını bildir/ });
    const dialog = salon.getByRole('dialog', { name: 'Mesajı bildir' });
    await report.press('Enter');
    await dialog.getByText(message.body, { exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Vazgeç' }).and(salon.locator(':focus')).waitFor();
    await salon.keyboard.press('Escape');
    await report.and(salon.locator(':focus')).waitFor();
    assert.deepEqual(requests, [], 'Cancelling a report does not contact the API');

    await report.click();
    const [response] = await Promise.all([
      salon.waitForResponse(reportUrl),
      dialog.getByRole('button', { name: 'Bildir', exact: true }).click(),
    ]);
    assert.ok(response.ok(), 'The seeded report can safely be submitted again');
    await item.getByRole('button', { name: 'Bildirildi' }).waitFor();
    assert.deepEqual(requests, [{ p_room_id: moderationRoomId, p_message_id: message.id }]);
  }

  async function verifyChatRetry(page, room, token) {
    const salon = await page.context().newPage();
    salon.setDefaultTimeout(10_000);
    const text = 'Yerel sohbet taslağı';
    try {
      checkEnforcedCsp(await salon.goto(`${appOrigin}/salon`), '/salon');
      const chat = salon.getByRole('region', { name: 'Mola sohbeti', exact: true });
      const draft = chat.getByRole('textbox', { name: 'Mesaj', exact: true });
      const send = chat.getByRole('button', { name: 'Gönder', exact: true });
      const sendUrl = `${appOrigin}/api/etut/send-message`;
      await salon.route(sendUrl, route => route.fulfill({
        status: 429,
        headers: { 'cache-control': 'private, no-store', vary: 'Authorization' },
        json: { data: null, error: { message: 'etut_chat_rate_limited' } },
      }), { times: 1 });

      async function submit() {
        const [response] = await Promise.all([salon.waitForResponse(sendUrl), send.click()]);
        return response;
      }

      await draft.fill(text);
      const feedUrl = `${appOrigin}/api/etut/get-chat`;
      const original = chat.getByText(pendingMessage, { exact: true });
      await original.waitFor();
      await salon.route(feedUrl, route => route.fulfill({
        status: 503,
        json: { data: null, error: { message: 'etut_api_unavailable' } },
      }));
      await salon.evaluate(() => window.dispatchEvent(new Event('focus')));
      const retry = chat.getByRole('button', { name: 'Sohbeti yenile' });
      await retry.waitFor();
      assert.equal(await original.count(), 0, 'Unverified messages disappear on a failed read');
      assert.ok(await send.isDisabled());
      assert.equal(await draft.inputValue(), text);
      await salon.unroute(feedUrl);
      await retry.press('Enter');
      await original.waitFor();
      assert.equal(await draft.inputValue(), text, 'Refreshing the feed never submits the draft');

      const limited = await submit();
      assert.equal(limited.status(), 429, 'The fixture simulates a chat sending limit');
      const { p_message_id: messageId } = limited.request().postDataJSON();
      assert.match(messageId, /^[0-9a-f-]{36}$/i);
      await chat.getByRole('alert').filter({ hasText: 'Kısa bir süre bekleyip tekrar mesaj gönder.' }).waitFor();
      assert.equal(await draft.inputValue(), text, 'A chat limit preserves the draft');
      await draft.and(salon.locator(':focus')).waitFor();

      const sent = await submit();
      assert.ok(sent.ok(), 'The explicit retry submits the draft to temporary Supabase');
      assert.equal(sent.request().postDataJSON().p_message_id, messageId, 'A retry reuses the original message identifier');
      await chat.getByRole('log').getByText(text, { exact: true }).waitFor();
      await send.waitFor();
      assert.equal(await draft.inputValue(), '', 'A confirmed send clears the draft');
      const feed = await appAction('get-chat', room, token, 200);
      assert.deepEqual(feed.messages.filter(message => message.body === text).map(message => message.id), [messageId]);
      await verifyReportConfirmation(salon, chat, feed.messages.find(message => message.body === pendingMessage));
      console.log('Chat browser verification passed: a simulated limit preserves the draft and an explicit retry delivers it once.');
    } finally {
      await salon.close();
    }
  }

  async function verifyChatReview(page, token) {
    const room = { p_room_id: moderationRoomId };
    const joined = await appAction('join-room', { ...room, p_seat: 1, p_invite_token: null, p_password: null }, token, 200);
    assert.equal(joined?.id, moderationRoomId, 'The administrator joins the temporary room as its owner');

    const before = await appAction('get-chat', room, token, 200);
    assert.ok(before?.messages.some(message => message.body === reviewedMessage), 'The reported message is initially visible to room members');

    await page.getByRole('button', { name: 'Bildirimleri aç' }).click();
    const pending = page.getByRole('list', { name: 'Bekleyen bildirimler' });
    const report = pending.getByRole('article').filter({ hasText: reviewedMessage });
    const reviewResponse = page.waitForResponse(response => response.url() === `${appOrigin}/api/etut/admin-review-chat-report` &&
      response.request().method() === 'POST');
    await report.getByRole('button', { name: 'İhlal olarak işaretle ve gizle' }).click();
    const response = await reviewResponse;
    assert.ok(response.ok(), 'The administrator saves the moderation decision from the browser');
    const { data: review } = await response.json();
    assert.equal(review?.decision, 'violation');
    assert.ok(Number.isFinite(Date.parse(review.reviewedAt)));
    await pending.getByText(pendingMessage, { exact: true }).waitFor();
    await report.waitFor({ state: 'detached' });

    await page.getByRole('button', { name: 'İncelenen' }).click();
    const reviewed = page.getByRole('list', { name: 'İncelenen bildirimler' })
      .getByRole('article').filter({ hasText: reviewedMessage });
    await reviewed.getByText('İhlal · Sohbetten gizlendi', { exact: true }).waitFor();
    assert.equal(await reviewed.locator('time').last().getAttribute('datetime'), review.reviewedAt);
    assert.equal(await reviewed.getByRole('button').count(), 0, 'The reviewed report no longer accepts decisions');

    const after = await appAction('get-chat', room, token, 200);
    assert.ok(after?.messages.some(message => message.body === pendingMessage), 'The unreviewed message remains visible');
    assert.ok(!after.messages.some(message => message.body === reviewedMessage), 'Room readers no longer receive the hidden message');
    await verifyChatRetry(page, room, token);
    await appAction('leave-room', room, token, 200);
    console.log('Moderation browser verification passed: a saved decision appears in reviewed reports and hides only the reported message.');
  }

  async function signedIn(page, email) {
    checkEnforcedCsp(await page.goto(`${appOrigin}/giris`), '/giris');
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
    await page.getByRole('button', { name: 'Çıkış yap', exact: true }).waitFor();
    return { token, userId: user.id };
  }

  async function openAdminPanel(page, email) {
    const session = await signedIn(page, email);
    checkEnforcedCsp(await page.goto(`${appOrigin}/yonetim`), '/yonetim');
    return session;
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
    const { token: learnerToken, userId: learnerId } = await openAdminPanel(learner, learnerEmail);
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

    const adminContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const admin = await adminContext.newPage();
    admin.setDefaultTimeout(10_000);
    const { token: initialToken } = await openAdminPanel(admin, adminEmail);
    await checkAccountSummary(adminEmail, initialToken);
    await admin.getByRole('heading', { name: 'İki adımlı doğrulama' }).waitFor();
    await expectDenied(initialToken, 'etut_admin_mfa_required');
    await verifyRestoredMfaSetup(admin, authOrigin);

    async function enroll(buttonName) {
      const enrolling = admin.waitForResponse(response => response.url() === `${authOrigin}/auth/v1/factors` &&
        response.request().method() === 'POST');
      await admin.getByRole('button', { name: buttonName, exact: true }).click();
      const response = await enrolling;
      assert.ok(response.ok(), 'GoTrue completes TOTP enrollment');
      const qr = admin.getByRole('img', { name: 'Doğrulama uygulaması için kurulum QR kodu' });
      const decoded = await qr.evaluate(async image => {
        if (!(image instanceof HTMLImageElement)) return false;
        await image.decode();
        return image.naturalWidth > 0 && image.naturalHeight > 0;
      });
      assert.ok(decoded, 'Chromium decodes the GoTrue TOTP setup QR image');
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
    await verifyRestoredAdminDashboard(admin, appOrigin, learnerEmail);
    await verifyAdminOutageRetry(admin, appOrigin, learnerEmail);
    let summary = await adminAction('summary', {}, elevatedToken, 200);
    assert.ok(summary?.members >= 2 && summary.bannedMembers === 0);
    for (const banned of [true, false]) {
      const result = await adminAction('set-ban', { p_user_id: learnerId, p_banned: banned }, elevatedToken, 200);
      assert.ok(result === null, 'A successful access change returns no member details');
      summary = await adminAction('summary', {}, elevatedToken, 200);
      assert.equal(summary.bannedMembers, Number(banned));
    }

    const audit = await adminAction('log', {}, elevatedToken, 200);
    assert.ok(Array.isArray(audit), 'The moderation audit is a list');
    const events = audit.filter(event => event?.member === learnerEmail);
    assert.equal(events.length, 2, 'The moderation audit includes both access changes for the fixture member');
    assert.ok(events[0].banned === false && events[1].banned === true && events[0].id > events[1].id,
      'The audit lists the latest access change first');
    assert.ok(events.every(event => event.admin === adminEmail && Number.isSafeInteger(event.id) && Number.isFinite(Date.parse(event.occurredAt))),
      'Audit entries record the authorized administrator, identifier and timestamp');
    assert.ok(events.every(event => Object.keys(event).sort().join(',') === 'admin,banned,id,member,occurredAt'),
      'Audit entries contain only the panel fields');

    const memberPage = await adminAction('members', { p_search: learnerEmail, p_offset: 0 }, elevatedToken, 200);
    assert.ok(memberPage?.total === 1 && memberPage.members?.length === 1, 'Member search returns one fixture match');
    const member = memberPage?.members?.[0];
    assert.ok(member?.id === learnerId && member.email === learnerEmail && member.username === 'mfa_learner',
      'The authorized member panel receives the matching fixture identity');
    assert.ok(member.verified === true && member.bannedAt === null && member.isAdmin === false && Number.isFinite(Date.parse(member.createdAt)),
      'The authorized member panel shows the restored access state and timestamp');
    assert.ok(Object.keys(member).sort().join(',') === 'bannedAt,createdAt,email,id,isAdmin,username,verified',
      'The member response contains only the panel fields');
    await verifyChatReview(admin, elevatedToken);

    const freshContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const returningAdmin = await freshContext.newPage();
    returningAdmin.setDefaultTimeout(10_000);
    const { token: freshToken } = await openAdminPanel(returningAdmin, adminEmail);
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
    const evidence = returningAdmin.getByText(pendingMessage, { exact: true });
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
    await verifyCrossTabAccountExport(browser, appOrigin, signedIn, adminEmail, learnerEmail);
    await verifyCrossTabProgress(browser, appOrigin, signedIn, adminEmail, learnerEmail);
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
