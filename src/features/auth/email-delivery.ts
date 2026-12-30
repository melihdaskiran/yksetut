export class EmailDeliveryError extends Error {
  constructor(readonly reason: 'rate-limit' | 'unconfirmed') {
    super(reason === 'rate-limit'
      ? 'E-posta gönderim sınırına ulaşıldı. Gelen kutunu ve spam klasörünü kontrol et. Mesaj yoksa daha sonra tekrar dene.'
      : 'Giriş yapmadan önce e-posta adresini doğrula.');
    this.name = 'EmailDeliveryError';
  }
}
