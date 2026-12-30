import { expect, it } from 'vitest';
import { accountPath, failedConfirmationPath, legacySalonPath, readInvite, salonPath } from './auth-navigation';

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

it('rebuilds failed confirmation redirects using only a validated invitation', () => {
  const hash = '#error=access_denied&error_code=otp_expired&error_description=private&access_token=discard';
  expect(failedConfirmationPath(`?davet=${invite}&email=discard&next=//other.test`, hash))
    .toBe(`/giris?davet=${invite}&onay=gecersiz`);
  expect(failedConfirmationPath('?davet=bad&error_code=otp_expired', '')).toBe('/giris?onay=gecersiz');
  expect(failedConfirmationPath('', '#error=access_denied')).toBe('/giris?onay=gecersiz');
});

it('ignores ordinary navigation, successful callbacks and unrelated query hints', () => {
  expect(failedConfirmationPath('?error_description=otp_expired', '#odalar')).toBeNull();
  expect(failedConfirmationPath(`?davet=${invite}`, '#type=signup&access_token=test')).toBeNull();
  expect(failedConfirmationPath('?error=other', '')).toBeNull();
});
