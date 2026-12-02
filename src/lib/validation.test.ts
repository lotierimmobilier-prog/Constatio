import { describe, expect, it } from 'vitest';
import { codePostalValide, emailValide, motDePasseValide, siretValide } from './validation';
import { traduireErreur } from './erreurs';

describe('validation', () => {
  it('reconnaît un e-mail', () => {
    expect(emailValide('claire@exemple.fr')).toBe(true);
    expect(emailValide('claire@exemple')).toBe(false);
    expect(emailValide('claire exemple.fr')).toBe(false);
  });
  it('exige 10 caractères pour le mot de passe', () => {
    expect(motDePasseValide('123456789')).toBe(false);
    expect(motDePasseValide('1234567890')).toBe(true);
  });
  it('contrôle la clé du SIRET', () => {
    expect(siretValide('732 829 320 00074')).toBe(true);
    expect(siretValide('73282932000075')).toBe(false);
    expect(siretValide('1234')).toBe(false);
  });
  it('contrôle le code postal', () => {
    expect(codePostalValide('34500')).toBe(true);
    expect(codePostalValide('3450')).toBe(false);
  });
});

describe('traduireErreur', () => {
  it('traduit par code', () => {
    expect(traduireErreur({ code: 'invalid_credentials' })).toBe('E-mail ou mot de passe incorrect.');
  });
  it('traduit par message quand le code manque', () => {
    expect(traduireErreur({ message: 'User already registered' })).toMatch(/existe déjà/);
    expect(traduireErreur(new TypeError('Failed to fetch'))).toMatch(/réseau/);
  });
  it('ne laisse jamais passer de message technique', () => {
    expect(traduireErreur({ message: 'pq: deadlock detected' })).toBe('Une erreur est survenue. Réessayez dans un instant.');
  });
});

import { liensPartage, numeroInternational } from './signature';
describe('transmettre le lien de signature', () => {
  const lien = 'https://constatio.fr/signer/abc-DEF_123';
  it('met un numéro français au format international', () => {
    expect(numeroInternational('06 12 34 56 78')).toBe('33612345678');
    expect(numeroInternational('+32 470 12 34 56')).toBe('32470123456');
    expect(numeroInternational('12345')).toBe('');
    expect(numeroInternational(null)).toBe('');
  });
  it('prépare WhatsApp, le SMS et l’e-mail avec le message et le destinataire connus', () => {
    const l = liensPartage(lien, { telephone: '0612345678', email: 'hugo@exemple.fr' });
    expect(l.whatsapp).toMatch(/^https:\/\/wa\.me\/33612345678\?text=Bonjour/);
    expect(decodeURIComponent(l.whatsapp)).toContain(lien);
    expect(l.sms).toMatch(/^sms:\+33612345678\?&body=/);
    expect(l.courriel).toMatch(/^mailto:hugo%40exemple\.fr\?subject=/);
    expect(decodeURIComponent(l.courriel)).toContain(lien);
  });
  it('laisse choisir le destinataire quand on ne le connaît pas', () => {
    const l = liensPartage(lien);
    expect(l.whatsapp).toMatch(/^https:\/\/wa\.me\/\?text=/);
    expect(l.sms).toMatch(/^sms:\?&body=/);
    expect(l.courriel).toMatch(/^mailto:\?subject=/);
  });
});
