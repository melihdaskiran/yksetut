import { expect, it } from 'vitest';
import { accountPath, legacySalonPath, readInvite, salonPath } from './auth-navigation';

const invite = 'a0'.repeat(24);

it('keeps valid invitations when moving between the home, account and salon routes', () => {
  expect(readInvite(`?davet=${invite}`)).toBe(invite);
  expect(legacySalonPath(`?davet=${invite}`, '')).toBe(salonPath(invite));
  expect(accountPath('/uye-ol', invite)).toBe(`/uye-ol?davet=${invite}`);
  expect(salonPath(invite)).toBe(`/salon?davet=${invite}`);
});

it('keeps the signup fragment on links sent before the home page moved', () => {
  const callback = '#type=signup&access_token=test-access&refresh_token=test-refresh';
  expect(legacySalonPath('', callback)).toBe(`/salon${callback}`);
  expect(legacySalonPath(`?davet=${invite}`, callback)).toBe(`/salon?davet=${invite}${callback}`);
});

it('drops malformed invites and leaves ordinary home page visits alone', () => {
  expect(readInvite('?davet=%2F%2Fevil.example')).toBeNull();
  expect(salonPath(invite.toUpperCase())).toBe('/salon');
  expect(accountPath('/giris', 'a')).toBe('/giris');
  expect(legacySalonPath('?davet=invalid', '#odalar')).toBeNull();
  expect(legacySalonPath('', '#type=signup')).toBeNull();
});
