import { describe, expect, it } from 'vitest';
import { decider, interpreterReponse } from './quittancio';
import { verifier } from './signature';
import { adresseReception, construireMessageSignabail, envoyerASignabail, idMessageSignabail, type EdlSigne } from './signabail-retour';

// Données fictives uniquement.
const SECRET = 'ZZREC0123456789abcdefghijklmnopqrstuv';
const T0 = Date.UTC(2026, 10, 30, 8, 0, 0);
const EDL: EdlSigne = {
  edlId: '00000000-0000-4000-a000-0000000000e1', type: 'entrant', dateEdl: '2026-11-29T14:30:00Z', signeLe: '2026-11-29T15:10:00Z',
  compteId: 'ws_zzrec_42', bailId: 'bail_zzrec_8f3a',
  document: { url: 'https://projet.supabase.co/storage/v1/object/sign/edl/o/e/pdf/s.pdf?token=abc', sha256: 'a'.repeat(64), octets: 812_000 },
};

describe('message « edl.signe » vers Signabail', () => {
  it('porte le bail, le compte, l’empreinte et une adresse de téléchargement, rien de personnel', () => {
    const m = construireMessageSignabail(EDL, { maintenant: T0 });
    if (!m.ok) throw new Error('message attendu');
    expect(m.id).toBe('constatio-edl-signe-00000000-0000-4000-a000-0000000000e1');
    expect(JSON.parse(m.corps)).toEqual({
      id: m.id, source: 'constatio', type: 'edl.signe', test: false, cree_le: '2026-11-30T08:00:00.000Z',
      compte: { id: 'ws_zzrec_42' }, bail: { id: 'bail_zzrec_8f3a' },
      edl: { id: EDL.edlId, type: 'entree', date: EDL.dateEdl, signe_le: EDL.signeLe },
      document: { nom: 'Etat des lieux entree 2026-11-29.pdf', sha256: 'a'.repeat(64), octets: 812_000, url: EDL.document.url },
    });
    // Ni nom, ni adresse du logement, ni e-mail : le bail est déjà chez Signabail.
    expect(Object.keys(JSON.parse(m.corps)).sort()).toEqual(['bail', 'compte', 'cree_le', 'document', 'edl', 'id', 'source', 'test', 'type']);
  });
  it('identifiant stable : un rejeu ne crée pas de doublon', () => {
    expect(idMessageSignabail('x')).toBe('constatio-edl-signe-x');
    const a = construireMessageSignabail(EDL, { maintenant: T0 }), b = construireMessageSignabail(EDL, { maintenant: T0 + 60_000 });
    expect(a.ok && b.ok && a.id === b.id).toBe(true);
  });
  it('sortie et mode test', () => {
    const m = construireMessageSignabail({ ...EDL, type: 'sortant' }, { maintenant: T0, test: true });
    if (!m.ok) throw new Error('message attendu');
    expect(JSON.parse(m.corps)).toMatchObject({ test: true, edl: { type: 'sortie' }, document: { nom: 'Etat des lieux sortie 2026-11-29.pdf' } });
  });
  it('refuse ce qui ne pourrait pas être rangé', () => {
    expect(construireMessageSignabail({ ...EDL, bailId: ' ' })).toEqual({ ok: false, detail: 'compte ou bail Signabail manquant' });
    expect(construireMessageSignabail({ ...EDL, compteId: '' }).ok).toBe(false);
    expect(construireMessageSignabail({ ...EDL, document: { ...EDL.document, sha256: 'abc' } })).toEqual({ ok: false, detail: 'empreinte du document absente' });
    expect(construireMessageSignabail({ ...EDL, document: { ...EDL.document, url: 'http://ailleurs.example/s.pdf' } })).toEqual({ ok: false, detail: 'adresse du document non sûre' });
    // Taille inconnue : le message part quand même, sans la taille.
    const sans = construireMessageSignabail({ ...EDL, document: { ...EDL.document, octets: 0 } });
    expect(sans.ok && 'octets' in JSON.parse(sans.corps).document).toBe(false);
  });
});

describe('adresse de réception', () => {
  it('https seulement, sauf boucle locale ; ni paramètre ni espace', () => {
    expect(adresseReception(' https://signabail.fr/api/constatio/edl/ ')).toBe('https://signabail.fr/api/constatio/edl');
    expect(adresseReception('http://127.0.0.1:54396/api/constatio/edl')).toBe('http://127.0.0.1:54396/api/constatio/edl');
    for (const a of ['http://signabail.fr/api', 'https://signabail.fr/api?x=1', 'https://signabail.fr/a b', 'ftp://signabail.fr', '', null, 12]) expect(adresseReception(a), String(a)).toBeNull();
  });
});

describe('envoi signé et suite donnée à la réponse', () => {
  it('signe le corps exact, avec le format commun aux deux sens', async () => {
    let vu: { url: string; entete: string; corps: string } | null = null;
    const faux = async (url: string, init: { headers: Record<string, string>; body: string }) => {
      vu = { url, entete: init.headers['X-Partenaire-Signature'], corps: init.body };
      return { status: 200, json: async () => ({ statut: 'recu' }) };
    };
    const m = construireMessageSignabail(EDL, { maintenant: T0 });
    if (!m.ok) throw new Error('message attendu');
    const r = await envoyerASignabail('https://signabail.example/api/constatio/edl', SECRET, m.corps, { fetch: faux, maintenant: T0 });
    expect(r).toEqual({ http: 200, corps: { statut: 'recu' } });
    expect(vu!.url).toBe('https://signabail.example/api/constatio/edl');
    expect(await verifier(SECRET, vu!.corps, vu!.entete, T0 + 1000)).toBe('valide');
    expect(await verifier('un-autre-secret-0123456789abcdefghij', vu!.corps, vu!.entete, T0 + 1000)).toBe('fausse');
  });
  it('une panne ne lève jamais ; bail inconnu : on réessaie ; refus de forme : on abandonne', async () => {
    const panne = async () => { throw new Error('réseau'); };
    const r = await envoyerASignabail('https://signabail.example/x', SECRET, '{}', { fetch: panne });
    expect(r).toEqual({ http: 0, corps: null });
    const cree = new Date(T0);
    expect(decider(interpreterReponse(r.http, r.corps), { creeLe: cree, echecs: 0 })).toMatchObject({ statut: 'attente', echecs: 1 });
    expect(decider(interpreterReponse(200, { statut: 'inconnu' }), { creeLe: cree, echecs: 0, maintenant: new Date(T0 + 3_600_000) }).statut).toBe('attente');
    expect(decider(interpreterReponse(200, { statut: 'inconnu' }), { creeLe: cree, echecs: 0, maintenant: new Date(T0 + 15 * 86_400_000) }).statut).toBe('abandonne');
    expect(decider(interpreterReponse(200, { statut: 'ignore' }), { creeLe: cree, echecs: 0 })).toMatchObject({ statut: 'envoye', resultat: 'ignore' });
    expect(decider(interpreterReponse(400, null), { creeLe: cree, echecs: 0 }).statut).toBe('abandonne');
  });
});
