import assert from 'node:assert/strict';

const roundProgressFields = ['completed', 'eligible', 'minutes', 'peers'];

function waitForAction(page, appOrigin, name) {
  return page.waitForResponse(response => response.url() === `${appOrigin}/api/etut/${name}` &&
    response.request().method() === 'POST');
}

async function readResult(response, action) {
  assert.ok(response.ok(), `The ${action} request succeeds.`);
  assert.equal(response.headers()['cache-control'], 'private, no-store');
  const { data, error } = await response.json();
  assert.equal(error, null, `The ${action} response has no application error.`);
  return data;
}

export async function verifyRoundProgress(browser, appOrigin) {
  const { ETUT_MFA_LEARNER_EMAIL: email, ETUT_MFA_TEST_PASSWORD: password, ETUT_PROGRESS_ROOM_ID: roomId } = process.env;
  assert.match(appOrigin, /^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/);
  assert.ok(email && password && roomId, 'The local round fixture and learner sign-in are configured.');

  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(12_000);
  try {
    await page.goto(`${appOrigin}/giris`);
    await page.getByLabel('E-posta', { exact: true }).fill(email);
    await page.getByLabel('Şifre', { exact: true }).fill(password);
    const [progressResponse] = await Promise.all([
      waitForAction(page, appOrigin, 'get-round-progress'),
      page.getByRole('button', { name: 'Giriş yap', exact: true }).click(),
    ]);
    const eligible = await readResult(progressResponse, 'round progress');
    assert.ok(eligible?.eligible && !eligible.completed && eligible.minutes === 25);
    assert.deepEqual(Object.keys(eligible).sort(), roundProgressFields);
    assert.deepEqual(eligible.peers, [], 'Peer labels are available after saving the round.');

    await page.waitForURL(`${appOrigin}/salon`);
    const room = page.getByRole('heading', { name: 'Yerel ilerleme etüdü', exact: true });
    await room.waitFor();
    const summary = page.getByRole('region', { name: 'Tur özeti', exact: true });
    await summary.getByText('Bu turun 25 dakikasını günlük hedefine ekleyebilirsin.', { exact: true }).waitFor();
    const [completeResponse] = await Promise.all([
      waitForAction(page, appOrigin, 'complete-round'),
      summary.getByRole('button', { name: 'Turu kaydet', exact: true }).click(),
    ]);
    assert.deepEqual(completeResponse.request().postDataJSON(), { p_room_id: roomId, p_round: 1 });
    const completed = await readResult(completeResponse, 'round completion');
    assert.ok(completed?.eligible && completed.completed && completed.minutes === 25);
    assert.deepEqual(Object.keys(completed).sort(), roundProgressFields);
    assert.equal(completed.peers.length, 1);
    const [peer] = completed.peers;
    assert.deepEqual(Object.keys(peer).sort(), ['id', 'label', 'reviewed']);
    assert.match(peer.id, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);
    assert.match(peer.label, /^Öğrenci [0-9A-F]{8}$/);
    assert.equal(peer.reviewed, false);

    const credit = summary.getByText('25 dk odak süresi kaydedildi.', { exact: true });
    await credit.waitFor();
    const peerTags = summary.getByRole('group', { name: `${peer.label} için teşekkür`, exact: true });
    const [reviewResponse] = await Promise.all([
      waitForAction(page, appOrigin, 'review-peer'),
      peerTags.getByRole('button', { name: 'Odaklı', exact: true }).click(),
    ]);
    assert.equal(await readResult(reviewResponse, 'peer feedback'), null);
    assert.deepEqual(reviewResponse.request().postDataJSON(), { p_room_id: roomId, p_round: 1, p_user_id: peer.id, p_tag: 'focused' });
    const thanked = summary.getByText('Teşekkür gönderildi', { exact: true });
    await thanked.waitFor();

    await page.reload();
    await credit.waitFor();
    await thanked.waitFor();
    assert.equal(await peerTags.count(), 0, 'The persisted feedback is already recorded after reloading.');

    const [leaveResponse] = await Promise.all([
      waitForAction(page, appOrigin, 'leave-room'),
      page.getByRole('button', { name: 'Haritaya dön', exact: true }).click(),
    ]);
    await readResult(leaveResponse, 'leaving the round fixture');
    await page.getByRole('heading', { name: 'Etüt salonu', exact: true }).waitFor();
    await room.waitFor({ state: 'detached' });
    console.log('Round credit and peer feedback persisted across reload in Chromium.');
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The local round verification failed.';
    throw new Error(message.replaceAll(email, '[redacted]').replaceAll(password, '[redacted]'));
  } finally {
    await page.close();
  }
}
