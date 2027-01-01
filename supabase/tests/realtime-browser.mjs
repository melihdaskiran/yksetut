import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { verifyRoomDirectory } from './room-directory-browser.mjs';

const redactions = new Set();
const roomName = 'Yerel Realtime etüdü';
const roomPassword = 'Local-Room-Realtime-8';
const activeTrackName = 'Yerel özel oynatıcı parçası';
const trackName = 'Yerel Realtime parçası';
const realtimeTimeout = 8_000;

// Reconnect and Realtime can both trigger reads. The app cancels the earlier
// one, sometimes after Chromium has already emitted its response headers.
async function readCompletedDirectory(page, url) {
  const request = await page.waitForEvent('requestfinished', {
    predicate: candidate => candidate.url() === url && candidate.method() === 'POST',
  });
  const response = await request.response();
  assert.ok(response?.ok(), 'The completed room directory request succeeded');
  return response.json();
}

async function eventually(read, message, timeout = realtimeTimeout) {
  const deadline = performance.now() + timeout;
  while (performance.now() < deadline) {
    const result = await read();
    if (result) return result;
    await delay(50);
  }
  throw new Error(message);
}

// Supabase supports the two Phoenix JSON serializers. Retain only the room
// update identifier from incoming frames, and never log outgoing credentials.
function phoenixMessage(payload) {
  if (typeof payload !== 'string') return {};
  const message = JSON.parse(payload);
  if (!Array.isArray(message)) return message;
  const [, ref, topic, event, body] = message;
  return { ref, topic, event, payload: body };
}

function watchRoomChanges(page, socketOrigin) {
  const connections = new Set();
  const updates = [];
  let postgresError = false;
  page.on('websocket', socket => {
    const url = new URL(socket.url());
    if (url.origin !== socketOrigin || url.pathname !== '/realtime/v1/websocket') return;
    const joins = new Map();
    connections.add(joins);
    socket.on('framesent', frame => {
      const { ref, topic, event, payload } = phoenixMessage(frame.payload);
      if (event === 'phx_leave') joins.delete(topic);
      if (event !== 'phx_join') return;
      const filter = payload?.config?.postgres_changes?.find(change =>
        change.schema === 'public' && change.table === 'etut_rooms' && change.event === 'UPDATE')?.filter;
      if (!filter?.startsWith('id=eq.')) return;
      joins.set(topic, { ref, roomId: filter.slice('id=eq.'.length), acknowledged: false, streaming: false });
    });
    socket.on('framereceived', frame => {
      const { ref, topic, event, payload } = phoenixMessage(frame.payload);
      const join = joins.get(topic);
      if (event === 'phx_reply' && join && join.ref === ref && payload?.status === 'ok') join.acknowledged = true;
      if (event === 'system' && join && payload?.extension === 'postgres_changes') {
        join.streaming = payload.status === 'ok';
        postgresError ||= payload.status === 'error';
      }
      const row = payload?.data;
      if (event === 'postgres_changes' && row?.schema === 'public' && row.table === 'etut_rooms' &&
        row.type === 'UPDATE' && row.record?.id && row.record.updated_at) {
        updates.push({ roomId: row.record.id, updatedAt: row.record.updated_at, scoped: join?.roomId === row.record.id });
      }
    });
    socket.on('close', () => connections.delete(joins));
  });

  function watching(roomId) {
    return [...connections].some(joins => [...joins.values()].some(join =>
      join.roomId === roomId && join.acknowledged && join.streaming));
  }

  return {
    updates,
    watching,
    async waitForSubscription(roomId, participant) {
      try {
        await eventually(() => watching(roomId), `${participant} room Postgres subscription was not ready`);
      } catch (error) {
        if (postgresError) throw new Error(`${participant} Realtime reported a Postgres subscription error`);
        throw error;
      }
    },
    nextUpdate: (roomId, from, message, updatedAt) => eventually(() => updates.slice(from).find(update =>
      update.roomId === roomId && update.scoped && (updatedAt === undefined || update.updatedAt === updatedAt)), message),
  };
}

async function startApp() {
  const listener = createServer();
  await once(listener.listen(0, '127.0.0.1'), 'listening');
  const { port } = listener.address();
  await new Promise(resolve => listener.close(resolve));
  const appOrigin = `http://127.0.0.1:${port}`;
  const resolve = createRequire(import.meta.url).resolve;
  const app = spawn(process.execPath, [resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1',
    '--port', String(port)], { stdio: ['ignore', 'inherit', 'inherit'] });
  return { app, appOrigin };
}

async function stopApp(app) {
  if (app.exitCode !== null || app.signalCode !== null) return;
  const exited = once(app, 'exit');
  app.kill('SIGTERM');
  await Promise.race([exited, delay(3_000, undefined, { ref: false })]);
  if (app.exitCode === null && app.signalCode === null) app.kill('SIGKILL');
}

async function verifyCachedPlaylistCancellation(page, appOrigin, roomId, trackId) {
  const captured = Promise.withResolvers();
  const release = Promise.withResolvers();
  await page.route(`${appOrigin}/api/etut/get-playlist`, async route => {
    try {
      const response = await route.fetch({ timeout: 5_000, maxRedirects: 0 });
      captured.resolve({ request: route.request(), response });
      await release.promise;
    } catch (error) {
      captured.reject(error);
    } finally {
      await route.abort().catch(() => {});
    }
  }, { times: 1 });

  try {
    const [{ request, response }] = await Promise.all([
      Promise.race([captured.promise, delay(realtimeTimeout, undefined, { ref: false }).then(() => {
        throw new Error('The pending private playlist request was not captured');
      })]),
      page.evaluate(() => window.dispatchEvent(new Event('online'))),
    ]);
    assert.equal(request.method(), 'POST', 'The pending playlist read uses the room API');
    assert.equal(request.postDataJSON()?.p_room_id, roomId, 'The pending playlist read targets the private room');
    assert.ok(response.ok(), 'The playlist read has an authorized response in flight');
    assert.equal((await response.json()).data?.selectedId, trackId, 'The authorized response contains the selected fixture track');

    const [failed] = await Promise.all([
      page.waitForEvent('requestfailed', { predicate: failedRequest => failedRequest === request }),
      page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))),
    ]);
    assert.match(failed.failure()?.errorText ?? '', /ERR_ABORTED/, 'Caching the page aborts the pending private playlist read');
  } finally {
    release.resolve();
  }
}

async function verifyInviteRequestCancellation(invitePage, sessionPage, appOrigin, roomId) {
  const inviteApi = `${appOrigin}/api/etut/get-invite`;
  const joinApi = `${appOrigin}/api/etut/join-room`;
  const joinCaptured = Promise.withResolvers();
  const release = Promise.withResolvers();
  await invitePage.route(joinApi, async route => {
    joinCaptured.resolve(route.request());
    await release.promise;
    // Release interception without forwarding the pending mutation to the server.
    await route.abort().catch(() => {});
  }, { times: 1 });

  try {
    const dialog = invitePage.getByRole('dialog', { name: 'Özel oda daveti' });
    await dialog.getByLabel('Oda parolası').fill(roomPassword);
    const [join] = await Promise.all([
      Promise.race([joinCaptured.promise, delay(realtimeTimeout, undefined, { ref: false }).then(() => {
        throw new Error('The pending invite join was not captured');
      })]),
      dialog.getByRole('button', { name: 'Odaya katıl', exact: true }).click(),
    ]);
    assert.equal(join.method(), 'POST', 'The dialog submits a join request');
    assert.ok((await join.headerValue('authorization'))?.startsWith('Bearer '), 'The join uses the fixture session');
    assert.equal(join.postDataJSON()?.p_room_id, roomId, 'The pending join targets the current private room');

    await sessionPage.bringToFront();
    const upstream = Promise.withResolvers();
    let readCanceled = false;
    await invitePage.route(inviteApi, async route => {
      try {
        const response = await route.fetch({ timeout: 5_000 });
        upstream.resolve({ request: route.request(), response });
        await release.promise;
        if (!readCanceled) await route.fulfill({ response });
      } catch (error) {
        upstream.reject(error);
      }
    }, { times: 1 });

    const [{ request, response }] = await Promise.all([
      Promise.race([upstream.promise, delay(realtimeTimeout, undefined, { ref: false }).then(() => {
        throw new Error('The pending private invite lookup was not captured');
      })]),
      invitePage.evaluate(() => window.dispatchEvent(new Event('online'))),
    ]);
    assert.ok(response.ok(), 'The invite lookup has an authorized response in flight');
    assert.equal((await response.json()).data?.id, roomId, 'The response contains the current private room');
    const [failedRead, failedJoin] = await Promise.all([
      invitePage.waitForEvent('requestfailed', { predicate: failedRequest => failedRequest === request }),
      invitePage.waitForEvent('requestfailed', { predicate: failedRequest => failedRequest === join }),
      sessionPage.getByRole('button', { name: 'Çıkış yap', exact: true }).click(),
      invitePage.getByRole('link', { name: 'Giriş yap', exact: true }).waitFor(),
    ]);
    readCanceled = true;
    assert.match(failedRead.failure()?.errorText ?? '', /ERR_ABORTED/, 'Cross-tab sign-out aborts the pending invite lookup');
    assert.match(failedJoin.failure()?.errorText ?? '', /ERR_ABORTED/, 'Cross-tab sign-out aborts the pending invite join');
    await dialog.waitFor({ state: 'detached' });
    console.log('Verified that cross-tab sign-out aborts the pending private invite lookup and join and removes its dialog in Chromium.');
  } finally {
    release.resolve();
  }
}

async function verifyRealtime() {
  const {
    NEXT_PUBLIC_SUPABASE_URL: serviceUrl, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key,
    ETUT_MFA_ADMIN_EMAIL: ownerEmail, ETUT_MFA_LEARNER_EMAIL: guestEmail, ETUT_MFA_TEST_PASSWORD: password,
  } = process.env;
  assert.equal(process.env.ETUT_CSP_MODE, 'enforce', 'Run the browser test with CSP enforcement');
  assert.match(serviceUrl ?? '', /^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/, 'Supabase must use a loopback fixture');
  assert.ok(key && ownerEmail && guestEmail && password, 'The local Supabase fixture credentials are required');
  for (const value of [key, password, roomPassword]) redactions.add(value);

  const service = new URL(serviceUrl);
  const socketOrigin = `ws://${service.host}`;
  const { app, appOrigin } = await startApp();
  let browser;

  async function signIn(email) {
    const context = await browser.newContext({ viewport: { width: 390, height: 850 }, reducedMotion: 'reduce' });
    context.setDefaultTimeout(10_000);
    const page = await context.newPage();
    const watch = watchRoomChanges(page, socketOrigin);
    const response = await page.goto(`${appOrigin}/giris`);
    const headers = response?.headers();
    const policy = headers?.['content-security-policy'] ?? '';
    assert.match(policy, /script-src [^;]*'nonce-[^']+'/);
    assert.ok(policy.split('; ').includes(`connect-src 'self' ${service.origin} ${socketOrigin}`),
      'Enforced CSP permits the local Realtime WebSocket');
    assert.equal(headers?.['content-security-policy-report-only'], undefined);

    await page.getByLabel('E-posta', { exact: true }).fill(email);
    await page.getByLabel('Şifre', { exact: true }).fill(password);
    const login = page.waitForResponse(candidate => {
      const url = new URL(candidate.url());
      return url.origin === service.origin && url.pathname === '/auth/v1/token' &&
        url.searchParams.get('grant_type') === 'password' && candidate.request().method() === 'POST';
    });
    await page.getByRole('button', { name: 'Giriş yap', exact: true }).click();
    const auth = await login;
    assert.ok(auth.ok(), 'Local GoTrue signs in the fixture account');
    const { access_token: token, user } = await auth.json();
    assert.ok(user?.email === email && typeof token === 'string', 'GoTrue returns the intended fixture session');
    redactions.add(token);
    await page.waitForURL(`${appOrigin}/salon`);
    return { page, token, watch };
  }

  async function action(token, name, body) {
    const response = await fetch(`${appOrigin}/api/etut/${name}`, {
      method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(5_000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    });
    assert.equal(response.status, 200, `Normal room action ${name} succeeds`);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const payload = await response.json();
    assert.equal(payload.error, null);
    return payload.data;
  }

  try {
    await eventually(async () => {
      if (app.exitCode !== null) throw new Error('Next.js exited before the Realtime test started');
      try {
        const response = await fetch(`${appOrigin}/giris`, { signal: AbortSignal.timeout(500) });
        await response.body?.cancel();
        return response.ok;
      } catch {
        return false;
      }
    }, 'The local Next.js listener did not become ready', 15_000);
    browser = await chromium.launch({ executablePath: process.env.ETUT_CHROMIUM_PATH });

    const owner = await signIn(ownerEmail);
    const { id: roomId, inviteToken } = await action(owner.token, 'create-room', {
      p_name: roomName, p_subject: 'Matematik', p_capacity: 4, p_visibility: 'private',
      p_work_minutes: 25, p_break_minutes: 5, p_password: roomPassword,
    });
    assert.match(roomId, /^[0-9a-f-]{36}$/);
    assert.ok(/^[0-9a-f]{48}$/.test(inviteToken), 'The owner receives a private room invitation');
    redactions.add(inviteToken);
    const added = await action(owner.token, 'add-track', {
      p_room_id: roomId, p_provider: 'youtube', p_media_id: 'LocalVideo1', p_title: activeTrackName,
    });
    assert.equal(added, null, 'Adding a track returns an empty acknowledgement');
    const playlist = await action(owner.token, 'get-playlist', { p_room_id: roomId });
    assert.deepEqual(Object.keys(playlist).sort(), ['selectedId', 'serverNow', 'startedAt', 'tracks']);
    assert.equal(playlist.selectedId, null);
    assert.equal(playlist.startedAt, null);
    assert.ok(Number.isSafeInteger(playlist.serverNow), 'The playlist includes the server clock in milliseconds');
    const selectedTrack = playlist.tracks.find(track => track.title === activeTrackName);
    assert.ok(selectedTrack?.id, 'The private room has a local player fixture');
    assert.deepEqual(Object.keys(selectedTrack).sort(), ['id', 'mediaId', 'provider', 'title']);
    const selected = await action(owner.token, 'select-track', { p_room_id: roomId, p_track_id: selectedTrack.id });
    assert.equal(selected, null, 'Selecting a track returns an empty acknowledgement');
    await owner.page.reload();
    const ownerRoom = owner.page.getByRole('heading', { name: roomName, level: 1, exact: true });
    await ownerRoom.waitFor();
    await owner.watch.waitForSubscription(roomId, 'Owner');

    const guest = await signIn(guestEmail);
    await guest.page.goto(`${appOrigin}/salon?davet=${inviteToken}`);
    const dialog = guest.page.getByRole('dialog', { name: 'Özel oda daveti' });
    await dialog.getByRole('heading', { name: roomName, exact: true }).waitFor();
    await dialog.getByLabel('Oda parolası').fill(roomPassword);
    await dialog.getByRole('button', { name: 'Parolayı göster' }).press('Enter');
    await dialog.getByRole('button', { name: 'Parolayı gizle' }).waitFor();
    const guestContext = guest.page.context();
    await guestContext.setOffline(true);
    assert.equal(await guest.page.evaluate(() => navigator.onLine), false);
    await guest.page.getByRole('button', { name: 'Daveti tekrar dene' }).waitFor();
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await guest.page.getByText(roomName, { exact: true }).count(), 0);
    assert.equal(await guest.page.getByLabel('Oda parolası').count(), 0);

    const beforeRotation = owner.watch.updates.length;
    await owner.page.getByText('Davet bağlantısı', { exact: true }).click();
    await owner.page.getByRole('button', { name: 'Bağlantıyı yenile', exact: true }).click();
    await owner.page.getByRole('button', { name: 'Yeni bağlantı oluştur', exact: true }).click();
    await owner.page.getByText('Davet bağlantısı yenilendi.', { exact: true }).waitFor();
    const inviteField = owner.page.getByLabel('Özel oda davet bağlantısı');
    assert.equal(await inviteField.count(), 0, 'Rotating an invitation never reveals its replacement automatically');
    await owner.page.getByRole('button', { name: 'Bağlantıyı göster', exact: true }).press('Enter');
    const link = await inviteField.inputValue();
    await inviteField.press('Escape');
    assert.equal(await inviteField.count(), 0, 'Escape removes the private URL from the document');
    const renewedInvite = URL.parse(link);
    const renewedToken = renewedInvite?.searchParams.get('davet');
    assert.ok(renewedInvite?.origin === appOrigin && renewedInvite.pathname === '/salon' &&
      renewedToken && /^[0-9a-f]{48}$/.test(renewedToken) && renewedToken !== inviteToken,
    'The owner receives a distinct local invitation');
    redactions.add(renewedToken);
    await ownerRoom.waitFor();
    await owner.watch.nextUpdate(roomId, beforeRotation, 'The owner did not receive the invite rotation update');

    await guestContext.setOffline(false);
    await dialog.waitFor({ state: 'detached' });
    await guest.page.getByRole('alert').filter({ hasText: 'Bu davet bağlantısı geçersiz.' }).waitFor();
    assert.equal(await guest.page.getByText(roomName, { exact: true }).count(), 0);

    await guest.page.goto(renewedInvite.href);
    await dialog.getByRole('heading', { name: roomName, exact: true }).waitFor();
    const passwordField = dialog.getByLabel('Oda parolası', { exact: true });
    const joinButton = dialog.getByRole('button', { name: 'Odaya katıl', exact: true });
    const joinUrl = `${appOrigin}/api/etut/join-room`;
    await guest.page.route(joinUrl, route => route.fulfill({
      status: 429,
      headers: { 'cache-control': 'private, no-store', vary: 'Authorization' },
      json: { data: null, error: { message: 'etut_password_rate_limited' } },
    }), { times: 1 });
    await passwordField.fill(roomPassword);
    const [limited] = await Promise.all([
      guest.page.waitForResponse(response => response.url() === joinUrl),
      joinButton.click(),
    ]);
    assert.equal(limited.status(), 429, 'The fixture simulates a password attempt limit');
    await dialog.getByRole('alert').filter({ hasText: 'Çok fazla yanlış şifre denedin.' }).waitFor();
    assert.ok(guest.page.url() === renewedInvite.href, 'The rate limit leaves the renewed invitation open');
    assert.ok(await passwordField.inputValue() === '', 'The form clears the submitted password after a rate limit');
    await eventually(() => passwordField.evaluate(input => input === document.activeElement),
      'The password field regains focus after the rate limit');

    await passwordField.fill(roomPassword);
    const beforeJoin = owner.watch.updates.length;
    const joinedAt = performance.now();
    const [joined] = await Promise.all([
      guest.page.waitForResponse(response => response.url() === joinUrl && response.request().method() === 'POST'),
      joinButton.click(),
    ]);
    assert.ok(joined.ok(), 'The guest joins successfully with the renewed invitation');
    const joinRequest = joined.request().postDataJSON();
    assert.ok(joinRequest?.p_room_id === roomId, 'The invitation join targets the room shown in the dialog');
    assert.ok(joinRequest?.p_invite_token === renewedToken, 'The invitation join uses the renewed link');
    const guestRoom = guest.page.getByRole('heading', { name: roomName, level: 1, exact: true });
    await guestRoom.waitFor();
    await guest.page.getByText('Başlamaya hazır', { exact: true }).waitFor();
    await guest.watch.waitForSubscription(roomId, 'Guest');
    await owner.watch.nextUpdate(roomId, beforeJoin, 'The owner did not receive the room join update');
    console.log('Verified that a simulated invite rate limit keeps the dialog open, clears the password and allows a fresh authorized join.');
    console.log('Verified private invite rotation, stale form closure on reconnect, and joining with the same room password.');

    const ownerBeforeRound = owner.watch.updates.length;
    const guestBeforeRound = guest.watch.updates.length;
    const [started] = await Promise.all([
      owner.page.waitForResponse(response => response.url() === `${appOrigin}/api/etut/start-round`),
      owner.page.getByRole('button', { name: 'Odaklanmayı başlat', exact: true }).click(),
    ]);
    assert.ok(started.ok(), 'The owner starts the shared round from the room controls');
    const { origin, 'sec-fetch-site': fetchSite } = await started.request().allHeaders();
    assert.equal(origin, appOrigin, 'Chromium sends the local fixture origin on the round request');
    assert.equal(fetchSite, 'same-origin', 'Chromium identifies the round request as same-origin');
    const { data: round } = await started.json();
    assert.equal(round?.round, 1);
    assert.deepEqual(Object.keys(round).sort(), ['breakMinutes', 'round', 'serverNow', 'startedAt', 'workMinutes']);
    assert.ok(Number.isSafeInteger(round.startedAt) && Number.isSafeInteger(round.serverNow),
      'The shared round includes the start time and server clock in milliseconds');
    const roundUpdate = await owner.watch.nextUpdate(roomId, ownerBeforeRound, 'The owner did not receive the round update');
    await guest.watch.nextUpdate(roomId, guestBeforeRound, 'The current guest did not receive the round update', roundUpdate.updatedAt);
    await guest.page.getByText('Odaklanma', { exact: true }).waitFor({ timeout: realtimeTimeout });
    assert.ok(performance.now() - joinedAt < 20_000, 'The guest clock changed before its first periodic sync');

    await guest.page.route('https://www.youtube-nocookie.com/embed/**', route => route.fulfill({
      contentType: 'text/html; charset=utf-8', body: '<title>Yerel oda oynatıcısı</title>',
    }));
    await guest.page.getByRole('button', { name: 'YouTube oynatıcısını aç', exact: true }).click();
    const playerTitle = `YouTube oynatıcı · ${activeTrackName}`;
    const player = guest.page.getByTitle(playerTitle, { exact: true });
    const playerDocument = guest.page.frameLocator(`iframe[title="${playerTitle}"]`).locator('title');
    await playerDocument.waitFor({ state: 'attached' });
    assert.equal(await playerDocument.textContent(), 'Yerel oda oynatıcısı');
    const guestDocument = await guest.page.evaluate(() => performance.timeOrigin);

    await verifyCachedPlaylistCancellation(guest.page, appOrigin, roomId, selectedTrack.id);
    await guestRoom.waitFor({ state: 'detached' });
    await player.waitFor({ state: 'detached' });
    assert.equal(await guest.page.getByText(activeTrackName, { exact: true }).count(), 0,
      'The private playlist is discarded before the document is cached');

    const directoryUrl = `${appOrigin}/api/etut/list-room-directory`;
    const resumeDirectory = Promise.withResolvers();
    const holdDirectory = async route => {
      await resumeDirectory.promise;
      await route.continue();
    };
    await guest.page.route(directoryUrl, holdDirectory);
    try {
      await Promise.all([
        guest.page.waitForRequest(directoryUrl),
        guest.page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))),
      ]);
      assert.equal(await guestRoom.count(), 0, 'A restored document waits for current membership before showing the private room');
      assert.equal(await player.count(), 0, 'The old player stays detached while membership is checked');
      const restoredDirectory = readCompletedDirectory(guest.page, directoryUrl);
      resumeDirectory.resolve();
      const directory = await restoredDirectory;
      assert.equal(directory.data?.activeRoom?.id, roomId, 'The fresh directory confirms membership');
      await guestRoom.waitFor();
      await guest.page.getByText('Odaklanma', { exact: true }).waitFor();
      assert.equal(await player.count(), 0, 'The player waits for another explicit click after restoration');
    } finally {
      resumeDirectory.resolve();
      await guest.page.unroute(directoryUrl, holdDirectory);
    }
    await guest.watch.waitForSubscription(roomId, 'Restored guest');
    await guest.page.getByRole('button', { name: 'YouTube oynatıcısını aç', exact: true }).click();
    await playerDocument.waitFor({ state: 'attached' });
    console.log('Verified private room and player cleanup, playlist request cancellation and membership revalidation on cached page events in Chromium.');

    const beforeLeave = owner.watch.updates.length;
    await action(guest.token, 'leave-room', { p_room_id: roomId });
    const leaveUpdate = await owner.watch.nextUpdate(roomId, beforeLeave, 'The owner did not receive the membership update');
    const music = owner.page.getByRole('region', { name: 'Oda müziği' });
    await music.getByLabel('YouTube video veya Spotify parça bağlantısı').fill('https://www.youtube.com/watch?v=M7lc1UVf-VE');
    await music.getByLabel('Başlık', { exact: false }).fill(trackName);
    const beforeTrack = owner.watch.updates.length;
    await music.getByRole('button', { name: 'Öner', exact: true }).click();
    const trackUpdate = await owner.watch.nextUpdate(roomId, beforeTrack, 'The owner did not receive the playlist update');
    assert.notEqual(trackUpdate.updatedAt, leaveUpdate.updatedAt);
    await owner.page.getByRole('link', { name: trackName, exact: true }).waitFor({ timeout: realtimeTimeout });

    // The owner frame confirms delivery of the committed mutation. Give the
    // remaining open guest subscription time to receive a frame if delivered.
    await delay(1_000);
    assert.ok(!guest.watch.updates.some(update => update.roomId === roomId &&
      [leaveUpdate.updatedAt, trackUpdate.updatedAt].includes(update.updatedAt)),
    'Private room updates must not reach the former guest on any topic');
    assert.ok(guest.watch.watching(roomId), 'The guest remained subscribed through the delivery check');
    assert.equal(await guest.page.getByRole('link', { name: trackName, exact: true }).count(), 0);

    await guestContext.setOffline(true);
    assert.equal(await guest.page.evaluate(() => navigator.onLine), false);
    const [directory] = await Promise.all([
      readCompletedDirectory(guest.page, directoryUrl),
      guestContext.setOffline(false),
    ]);
    assert.equal(directory.data?.activeRoom, null, 'The revalidated directory has no active private room');
    await guest.page.getByRole('heading', { name: 'Etüt salonu', exact: true }).waitFor();
    await player.waitFor({ state: 'detached' });
    assert.equal(await guest.page.evaluate(() => performance.timeOrigin), guestDocument, 'Reconnecting preserves the document');
    assert.equal(await guestRoom.count(), 0, 'Reconnecting closes the former guest’s private room');
    assert.equal(await guest.page.getByText(activeTrackName, { exact: true }).count(), 0, 'The private track is removed with the player');
    console.log('Verified private room Realtime and live player teardown after reconnect under enforced CSP.');

    if (process.env.ETUT_TEST_DIRECTORY === '1') {
      await verifyRoomDirectory(guest.page, (name, body) => action(guest.token, name, body));
    }

    const sessionPage = await guestContext.newPage();
    await sessionPage.goto(`${appOrigin}/salon`);
    await sessionPage.getByRole('button', { name: 'Çıkış yap', exact: true }).waitFor();
    await guest.page.goto(renewedInvite.href);
    await dialog.getByRole('heading', { name: roomName, exact: true }).waitFor();
    await verifyInviteRequestCancellation(guest.page, sessionPage, appOrigin, roomId);
  } finally {
    try {
      await browser?.close();
    } finally {
      await stopApp(app);
    }
  }
}

try {
  await verifyRealtime();
} catch (error) {
  let message = error instanceof Error ? `${error.message}\n${error.stack?.split('\n').find(line =>
    line.includes('realtime-browser.mjs:')) ?? ''}` : 'The local Realtime browser test failed';
  for (const secret of redactions) message = message.replaceAll(secret, '[redacted]');
  console.error(message.trim());
  process.exitCode = 1;
}
