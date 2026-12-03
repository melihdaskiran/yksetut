export const privacyNoticeVersion = '2026-12-03';
export const privacyAcknowledgementRequired = 'Devam etmek için aydınlatma metnini okuyup kutucuğu işaretle.';

export type ProfileInput = {
  username: string;
  age: number;
  noticeVersion: string;
};

export type AccountProfile = ProfileInput & { acknowledgedAt: string };

export function readProfileInput(data: FormData): ProfileInput {
  const username = String(data.get('username') ?? '').trim();
  const age = Number(data.get('age'));
  if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) {
    throw new Error('Kullanıcı adı 3–24 karakter olmalı. İngilizce harf, rakam ve alt çizgi kullan.');
  }
  if (!Number.isInteger(age) || age < 1 || age > 120) {
    throw new Error('Yaşını tam sayı olarak gir.');
  }
  if (data.get('privacyAcknowledged') !== 'on') {
    throw new Error(privacyAcknowledgementRequired);
  }
  return { username: username.toLowerCase(), age, noticeVersion: privacyNoticeVersion };
}
