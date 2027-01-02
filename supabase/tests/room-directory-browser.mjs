import assert from 'node:assert/strict';

const limitMessage = 'Son 30 dakikada 5 oda açtın. Yeni oda açmak için biraz bekle.';
const rejectedName = 'Yerel kota denemesi';
const draftSubject = 'Fizik';
const draftPassword = 'Yerel-Oda-2026';

async function fillCreationQuota(runRoomAction) {
  for (const [index, visibility] of ['public', 'private', 'public', 'private', 'public'].entries()) {
    const room = await runRoomAction('create-room', {
      p_name: `Yerel kota etüdü ${index + 1}`,
      p_subject: 'Matematik',
      p_capacity: 6,
      p_visibility: visibility,
      p_work_minutes: 25,
      p_break_minutes: 5,
      p_password: null,
    });
    assert.ok(room?.id, 'A normal creation uses one slot from the local mixed-visibility quota');
    await runRoomAction('leave-room', { p_room_id: room.id });
  }
}

async function verifyLobbyInvite(page, privateRooms) {
  const manage = privateRooms.getByRole('button', { name: 'Davet bağlantısı · Yerel özel etüt 01', exact: true });
  await manage.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Özel oda daveti' });
  const reveal = dialog.getByRole('button', { name: 'Bağlantıyı göster' });
  const link = dialog.getByRole('textbox', { name: 'Özel oda davet bağlantısı' });
  await reveal.click();
  const original = await link.inputValue();
  await dialog.getByRole('button', { name: 'Bağlantıyı yenile' }).click();
  assert.equal(await link.count(), 0);
  await dialog.getByRole('button', { name: 'Yeni bağlantı oluştur' }).click();
  await dialog.getByText('Davet bağlantısı yenilendi.', { exact: true }).waitFor();
  await reveal.click();
  assert.ok(await link.inputValue() !== original, 'The owner gets a different link without joining');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.ok(await manage.evaluate(button => button === document.activeElement), 'Focus returns to the same room');
}

async function checkDirectoryPages(page) {
  const publicRooms = page.getByRole('region', { name: 'Etüt odalarını bul', exact: true });
  const privateRooms = page.getByRole('region', { name: 'Özel odaların', exact: true });
  const publicPages = page.getByRole('navigation', { name: 'Açık oda sayfaları', exact: true });
  const privatePages = page.getByRole('navigation', { name: 'Özel oda sayfaları', exact: true });
  const next = { name: 'Sonraki sayfa', exact: true };
  const previous = { name: 'Önceki sayfa', exact: true };
  const latestPublic = publicRooms.getByRole('button', { name: /Yerel açık etüt 26/ });
  const olderPublic = publicRooms.getByRole('button', { name: /Yerel açık etüt 01/ });
  const latestPrivate = privateRooms.getByRole('button', { name: 'Yerel özel etüt 26', exact: true });
  const olderPrivate = privateRooms.getByRole('button', { name: 'Yerel özel etüt 01', exact: true });
  const unrelatedRoom = page.getByText('Moderasyon test odası', { exact: true });

  await latestPublic.waitFor();
  await latestPrivate.waitFor();
  assert.equal(await publicRooms.locator('.etut-room-row').count(), 24, 'The first public page is bounded');
  assert.equal(await privateRooms.getByRole('button', { name: /^Yerel (özel etüt|kota etüdü) / }).count(), 24,
    'The first private page is bounded');
  assert.equal(await olderPublic.count(), 0);
  assert.equal(await olderPrivate.count(), 0);
  assert.equal(await unrelatedRoom.count(), 0, 'Another owner’s private room is absent');

  const list = publicRooms.locator('.etut-room-list');
  await list.evaluate(element => { element.scrollTop = element.scrollHeight; });
  assert.ok(await list.evaluate(element => element.scrollTop > 0));
  await publicPages.getByRole('button', next).click();
  await olderPublic.waitFor();
  assert.equal(await list.evaluate(element => element.scrollTop), 0);
  assert.match(await publicPages.innerText(), /Sayfa\s+2/);
  assert.match(await privatePages.innerText(), /Sayfa\s+1/);
  assert.ok(await latestPrivate.isVisible(), 'Changing the public page preserves the private page');
  assert.equal(await latestPublic.count(), 0);
  assert.ok(await publicPages.getByRole('button', next).isDisabled(), 'The final public page has no next page');

  await privatePages.getByRole('button', next).click();
  await olderPrivate.waitFor();
  assert.ok(await olderPublic.isVisible(), 'Changing the private page preserves the public page');
  assert.equal(await latestPrivate.count(), 0);
  assert.equal(await unrelatedRoom.count(), 0, 'Another owner’s private room stays outside the private pages');
  assert.ok(await privatePages.getByRole('button', next).isDisabled(), 'The final private page has no next page');

  await publicPages.getByRole('button', previous).click();
  await latestPublic.waitFor();
  assert.ok(await olderPrivate.isVisible());
  await publicPages.getByRole('button', next).click();
  await olderPublic.waitFor();

  await privatePages.getByRole('button', previous).click();
  await latestPrivate.waitFor();
  assert.ok(await olderPublic.isVisible());
  await privatePages.getByRole('button', next).click();
  await olderPrivate.waitFor();

  await verifyLobbyInvite(page, privateRooms);
  return { olderPrivate, olderPublic };
}

async function expectCreationLimit(page) {
  await page.getByRole('button', { name: 'Oda kur', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Oda oluştur', exact: true });
  const name = form.getByLabel('Oda adı', { exact: true });
  const subject = form.getByLabel('Ders veya konu', { exact: true });
  const visibility = form.getByRole('radio', { name: 'Özel', exact: true });
  const duration = form.getByRole('radio', { name: '40 / 10 dk', exact: true });
  const password = form.getByLabel(/^Oda parolası/);

  await name.fill(rejectedName);
  await subject.fill(draftSubject);
  await visibility.check();
  await duration.check();
  await password.fill(draftPassword);
  const createUrl = new URL('/api/etut/create-room', page.url()).href;
  const [denied] = await Promise.all([
    page.waitForResponse(response => response.url() === createUrl && response.request().method() === 'POST'),
    form.getByRole('button', { name: 'Odayı oluştur', exact: true }).click(),
  ]);
  assert.equal(denied.status(), 429, 'The real API rejects step six of the creation quota');
  assert.equal(denied.headers()['cache-control'], 'private, no-store');
  assert.equal((await denied.json()).error?.message, 'etut_room_creation_rate_limited');
  await form.getByRole('alert').filter({ hasText: limitMessage }).waitFor();

  assert.equal(await name.inputValue(), rejectedName);
  assert.equal(await subject.inputValue(), draftSubject);
  assert.ok(await visibility.isChecked());
  assert.ok(await duration.isChecked());
  assert.ok(await password.inputValue() === draftPassword, 'The private room password stays in the draft');
  await form.getByRole('button', { name: 'Vazgeç', exact: true }).click();
  await form.waitFor({ state: 'detached' });
}

export async function verifyRoomDirectory(page, runRoomAction) {
  await fillCreationQuota(runRoomAction);
  await page.reload();
  const { olderPublic, olderPrivate } = await checkDirectoryPages(page);
  await expectCreationLimit(page);
  assert.ok(await olderPublic.isVisible(), 'Quota rejection preserves the selected public page');
  assert.ok(await olderPrivate.isVisible(), 'Quota rejection preserves the selected private page');
  assert.equal(await page.getByText(rejectedName, { exact: true }).count(), 0);
  console.log('Mobile room directory and mixed-visibility creation quota verified against local Supabase.');
}
