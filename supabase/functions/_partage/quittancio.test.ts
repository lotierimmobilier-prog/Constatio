import { describe, expect, it } from 'vitest';
import { verifier } from './signature';
import {
  adresseBase, construireDemandeLiaison, construireMessageEdl, decider, ECHECS_MAX, enBase64, idMessageEdl, interpreterReponse, lireReponseLiaison,
  choisirCompte, enMo, limitePdf, nomDocument, nomsLocataires, normaliserCode, PDF_MAX_OCTETS, poster, type EdlAEnvoyer,
} from './quittancio';

// Données fictives uniquement.
const SECRET = 'secret-de-test-0123456789abcdef0123456789';
const T0 = Date.UTC(2026, 10, 30, 8, 0, 0);
const EDL: EdlAEnvoyer = {
  edlId: '00000000-0000-4000-a000-0000000000e1', type: 'entrant', dateEdl: '2026-11-29T14:30:00Z',
  compte: { id: '00000000-0000-4000-a000-00000000000f', email: 'ZZREC-Titulaire@Example.test' },
  logement: { adresse: '12 rue des Balances', code_postal: '34500', ville: 'Béziers' },
  locataires: [{ prenom: 'Hugo', nom: 'ZZREC Marty' }, { prenom: 'Léa', nom: 'ZZREC Roux' }],
};
const pdf = (n = 400) => { const o = new Uint8Array(n); o.set([0x25, 0x50, 0x44, 0x46, 0x2d]); o.fill(65, 5); return o; };

describe('code de liaison', () => {
  it('accepte les saisies courantes et les met en forme', () => {
    expect(normaliserCode('K3M9Z-BXD4T')).toBe('K3M9Z-BXD4T');
    expect(normaliserCode(' k3m9z bxd4t ')).toBe('K3M9Z-BXD4T');
    expect(normaliserCode('k3m9zbxd4t')).toBe('K3M9Z-BXD4T');
  });
  it('refuse ce qui n’a pas dix caractères', () => {
    expect(normaliserCode('K3M9Z')).toBeNull();
    expect(normaliserCode('K3M9Z-BXD4T-X')).toBeNull();
    expect(normaliserCode('')).toBeNull();
    expect(normaliserCode(42)).toBeNull();
  });
});

describe('adresse de base', () => {
  it('retire la barre finale et refuse le clair hors boucle locale', () => {
    expect(adresseBase('https://quittancio.example/api/liaison/')).toBe('https://quittancio.example/api/liaison');
    expect(adresseBase('http://quittancio.example/api/liaison')).toBeNull();
    expect(adresseBase('http://127.0.0.1:3000/api/liaison')).toBe('http://127.0.0.1:3000/api/liaison');
    expect(adresseBase('https://x.example/a b')).toBeNull();
    expect(adresseBase(undefined)).toBeNull();
  });
});

describe('demande de liaison', () => {
  it('porte le contrat de Quittancio, rien de plus', () => {
    const d = construireDemandeLiaison({ code: 'k3m9z bxd4t', compte: { id: 'org-1', email: 'Titulaire@Example.test' }, maintenant: T0, uuid: 'abc' })!;
    expect(d.id).toBe('liaison-abc');
    expect(JSON.parse(d.corps)).toEqual({ id: 'liaison-abc', source: 'constatio', type: 'liaison.demande', cree_le: '2026-11-30T08:00:00.000Z', code: 'K3M9Z-BXD4T', compte: { id: 'org-1', email: 'titulaire@example.test' } });
  });
  it('refuse un code mal formé, un compte vide ou une adresse invalide', () => {
    expect(construireDemandeLiaison({ code: 'abc', compte: { id: 'o', email: 'a@b.fr' } })).toBeNull();
    expect(construireDemandeLiaison({ code: 'K3M9Z-BXD4T', compte: { id: '', email: 'a@b.fr' } })).toBeNull();
    expect(construireDemandeLiaison({ code: 'K3M9Z-BXD4T', compte: { id: 'o', email: 'pas-une-adresse' } })).toBeNull();
  });
  it('interprète les réponses de Quittancio', () => {
    expect(lireReponseLiaison(200, { statut: 'ok', compte: 'Agence ZZREC' })).toEqual({ issue: 'ok', nomCompte: 'Agence ZZREC' });
    expect(lireReponseLiaison(200, { statut: 'ok' })).toEqual({ issue: 'ok', nomCompte: 'votre compte Quittancio' });
    expect(lireReponseLiaison(200, { statut: 'refuse' }).issue).toBe('refuse');
    expect(lireReponseLiaison(200, { statut: 'conflit' }).issue).toBe('conflit');
    expect(lireReponseLiaison(401, null).issue).toBe('signature');
    expect(lireReponseLiaison(429, null).issue).toBe('trop_d_essais');
    expect(lireReponseLiaison(503, null).issue).toBe('non_regle');
    expect(lireReponseLiaison(400, null).issue).toBe('format');
    expect(lireReponseLiaison(500, null).issue).toBe('indisponible');
    expect(lireReponseLiaison(200, { statut: 'autre' }).issue).toBe('indisponible');
  });
});

describe('message « edl.termine »', () => {
  it('suit le contrat, avec l’empreinte du PDF et un identifiant stable', async () => {
    const octets = pdf();
    const m = await construireMessageEdl(EDL, octets, { maintenant: T0 });
    expect(m.ok).toBe(true);
    if (!m.ok) return;
    const c = JSON.parse(m.corps);
    expect(c.id).toBe(`constatio-edl-termine-${EDL.edlId}`);
    expect(c).toMatchObject({ source: 'constatio', type: 'edl.termine', test: false, cree_le: '2026-11-30T08:00:00.000Z' });
    expect(c.compte).toEqual({ id: EDL.compte.id, email: 'zzrec-titulaire@example.test' });
    expect(c.logement).toEqual({ adresse: '12 rue des Balances', code_postal: '34500', ville: 'Béziers' });
    expect(c.locataires).toEqual([{ nom: 'ZZREC Marty' }, { nom: 'ZZREC Roux' }]);
    expect(c.document.nom).toBe('Etat des lieux entree 2026-11-29.pdf');
    expect(c.document.sha256).toBe(m.sha256);
    expect(c.document.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(Uint8Array.from(atob(c.document.pdf_base64), (x) => x.charCodeAt(0))).toEqual(octets);
    expect(c).not.toHaveProperty('reprise');
  });
  it('est identique pour un même état des lieux (idempotence par l’identifiant)', async () => {
    expect(idMessageEdl('x')).toBe('constatio-edl-termine-x');
    const a = await construireMessageEdl(EDL, pdf(), { maintenant: T0 }), b = await construireMessageEdl(EDL, pdf(), { maintenant: T0 + 5000 });
    expect(a.ok && b.ok && JSON.parse(a.corps).id === JSON.parse(b.corps).id).toBe(true);
  });
  it('ne contient que les clés prévues : aucune donnée de plus ne part', async () => {
    const m = await construireMessageEdl({ ...EDL, locataires: [{ prenom: 'Hugo', nom: 'ZZREC Marty' }] }, pdf(), { maintenant: T0 });
    if (!m.ok) throw new Error('refus inattendu');
    const c = JSON.parse(m.corps);
    expect(Object.keys(c).sort()).toEqual(['compte', 'cree_le', 'document', 'id', 'locataires', 'logement', 'source', 'test', 'type']);
    expect(Object.keys(c.document).sort()).toEqual(['nom', 'pdf_base64', 'sha256']);
    expect(Object.keys(c.locataires[0])).toEqual(['nom']);
    expect(m.corps).not.toContain('Hugo');
  });
  it('accepte exactement 2 Mo et refuse au-delà, sans rien envoyer', async () => {
    expect((await construireMessageEdl(EDL, pdf(PDF_MAX_OCTETS), { maintenant: T0 })).ok).toBe(true);
    const trop = await construireMessageEdl(EDL, pdf(PDF_MAX_OCTETS + 1), { maintenant: T0 });
    expect(trop).toMatchObject({ ok: false, motif: 'pdf_trop_lourd' });
  });
  it('PDF trop lourd : la taille est rendue pour être journalisée, et la limite se règle', async () => {
    const lourd = pdf(3 * 1024 * 1024);
    const refus = await construireMessageEdl(EDL, lourd, { maintenant: T0 });
    expect(refus).toMatchObject({ ok: false, motif: 'pdf_trop_lourd', octets: 3 * 1024 * 1024 });
    expect((refus as { detail: string }).detail).toBe('le PDF signé pèse 3,0 Mo (3145728 octets), la limite est de 2,0 Mo');
    // Une fois la limite relevée dans l'administration, le même document part.
    expect(await construireMessageEdl(EDL, lourd, { maintenant: T0, maxOctets: 4 * 1024 * 1024 })).toMatchObject({ ok: true, octets: 3 * 1024 * 1024 });
    // Une limite abaissée s'applique aussi.
    expect((await construireMessageEdl(EDL, pdf(1_500_000), { maintenant: T0, maxOctets: 1024 * 1024 })).ok).toBe(false);
  });
  it('limite réglée : bornée entre 1 et 20 Mo, 2 Mo si elle manque ou ne se lit pas', () => {
    expect(limitePdf(undefined)).toBe(PDF_MAX_OCTETS);
    expect(limitePdf('beaucoup')).toBe(PDF_MAX_OCTETS);
    expect(limitePdf(null)).toBe(PDF_MAX_OCTETS);
    expect(limitePdf(4 * 1024 * 1024)).toBe(4 * 1024 * 1024);
    expect(limitePdf('5242880')).toBe(5242880);
    expect(limitePdf(10)).toBe(1024 * 1024);
    expect(limitePdf(10 ** 12)).toBe(20 * 1024 * 1024);
    expect(enMo(2_516_582)).toBe('2,4 Mo');
  });
  it('mode test : le même message, marqué « test: true », pour un contrôle de bout en bout', async () => {
    const reel = await construireMessageEdl(EDL, pdf(), { maintenant: T0 });
    const essai = await construireMessageEdl(EDL, pdf(), { maintenant: T0, test: true });
    if (!reel.ok || !essai.ok) throw new Error('message attendu');
    expect(JSON.parse(reel.corps).test).toBe(false);
    expect(JSON.parse(essai.corps).test).toBe(true);
    expect(essai.test).toBe(true);
    // Rien d'autre ne change : même identifiant, même document, même empreinte.
    expect({ ...JSON.parse(essai.corps), test: false }).toEqual(JSON.parse(reel.corps));
    // Signé comme un vrai : Quittancio contrôle la signature avant de répondre « ignore ».
    let recu: { entete: string; corps: string } | null = null;
    const quittancio = async (_url: string, init: { headers: Record<string, string>; body: string }) => {
      recu = { entete: init.headers['X-Partenaire-Signature'], corps: init.body };
      return { status: 200, json: async () => ({ statut: JSON.parse(init.body).test ? 'ignore' : 'recu' }) };
    };
    const reponse = await poster('https://quittancio.example/api/liaison', 'documents', SECRET, essai.corps, { fetch: quittancio, maintenant: T0 });
    expect(await verifier(SECRET, recu!.corps, recu!.entete, T0 + 1000)).toBe('valide');
    expect(decider(interpreterReponse(reponse.http, reponse.corps), { creeLe: new Date(T0), echecs: 0 })).toMatchObject({ statut: 'envoye', resultat: 'ignore' });
  });
  it('refuse un PDF vide ou qui n’en est pas un', async () => {
    expect(await construireMessageEdl(EDL, new Uint8Array(0), { maintenant: T0 })).toMatchObject({ ok: false, motif: 'pdf_vide' });
    expect(await construireMessageEdl(EDL, new TextEncoder().encode('<html>'), { maintenant: T0 })).toMatchObject({ ok: false, motif: 'pdf_illisible' });
  });
  it('base64 d’un gros fichier sans dépasser la pile', () => {
    expect(atob(enBase64(pdf(PDF_MAX_OCTETS))).length).toBe(PDF_MAX_OCTETS);
  });
  it('nom du fichier sans adresse ni nom ; locataires sans mandataire ni doublon', () => {
    expect(nomDocument('sortant', '2026-12-01T09:00:00Z')).toBe('Etat des lieux sortie 2026-12-01.pdf');
    expect(nomDocument('releve', 'n’importe quoi')).toBe('Etat des lieux releve sans-date.pdf');
    expect(nomsLocataires([{ nom: ' ZZREC Marty ' }, { nom: 'zzrec marty' }, { nom: '' }, { nom: 'ZZREC Roux' }])).toEqual([{ nom: 'ZZREC Marty' }, { nom: 'ZZREC Roux' }]);
  });
});

describe('réponses à un envoi', () => {
  it('recu, deja, refuse, ignore : définitif', () => {
    for (const s of ['recu', 'deja', 'refuse', 'ignore'] as const) expect(interpreterReponse(200, { statut: s })).toEqual({ sort: 'definitif', resultat: s });
  });
  it('inconnu : on réessaie ; 400 et 413 : on abandonne ; le reste : échec technique', () => {
    expect(interpreterReponse(200, { statut: 'inconnu' }).sort).toBe('inconnu');
    expect(interpreterReponse(400, null).sort).toBe('abandon');
    expect(interpreterReponse(413, null).sort).toBe('abandon');
    for (const h of [401, 503, 500, 429, 0]) expect(interpreterReponse(h, null).sort).toBe('echec');
    expect(interpreterReponse(200, {}).sort).toBe('echec');
  });
});

describe('décision après réponse', () => {
  const cree = new Date(T0);
  it('définitif : clos, et la note signale un refus', () => {
    expect(decider({ sort: 'definitif', resultat: 'recu' }, { creeLe: cree, echecs: 0 })).toEqual({ statut: 'envoye', resultat: 'recu', note: null });
    // Un message d'essai est clos lui aussi, et la note dit pourquoi rien n'a été rangé.
    expect(decider({ sort: 'definitif', resultat: 'ignore' }, { creeLe: cree, echecs: 0 })).toEqual({ statut: 'envoye', resultat: 'ignore', note: 'message d’essai : Quittancio l’a contrôlé sans le ranger' });
    expect(decider({ sort: 'definitif', resultat: 'refuse' }, { creeLe: cree, echecs: 0 })).toMatchObject({ statut: 'envoye', resultat: 'refuse' });
  });
  it('inconnu : nouvel essai dans un quart d’heure pendant 14 jours, puis abandon', () => {
    const d = decider({ sort: 'inconnu' }, { creeLe: cree, echecs: 0, maintenant: new Date(T0 + 3_600_000) });
    expect(d).toMatchObject({ statut: 'attente', echecs: 0 });
    if (d.statut === 'attente') expect(d.prochain.getTime()).toBe(T0 + 3_600_000 + 15 * 60_000);
    expect(decider({ sort: 'inconnu' }, { creeLe: cree, echecs: 0, maintenant: new Date(T0 + 14 * 86_400_000 - 1000) }).statut).toBe('attente');
    expect(decider({ sort: 'inconnu' }, { creeLe: cree, echecs: 0, maintenant: new Date(T0 + 14 * 86_400_000) }).statut).toBe('abandonne');
  });
  it('échec technique : réessai limité', () => {
    expect(decider({ sort: 'echec', motif: 'x' }, { creeLe: cree, echecs: 0 })).toMatchObject({ statut: 'attente', echecs: 1 });
    expect(decider({ sort: 'echec', motif: 'x' }, { creeLe: cree, echecs: ECHECS_MAX - 2 })).toMatchObject({ statut: 'attente' });
    expect(decider({ sort: 'echec', motif: 'x' }, { creeLe: cree, echecs: ECHECS_MAX - 1 }).statut).toBe('abandonne');
  });
  it('abandon immédiat sur 400/413', () => {
    expect(decider({ sort: 'abandon', motif: 'm', code: 'format' }, { creeLe: cree, echecs: 0 })).toEqual({ statut: 'abandonne', note: 'm', motif: 'format' });
  });
});

describe('motif gardé pour le suivi', () => {
  const cree = new Date(T0);
  it('inconnu, échec, format, taille : chaque arrêt ou attente dit pourquoi', () => {
    expect(decider(interpreterReponse(200, { statut: 'inconnu' }), { creeLe: cree, echecs: 0, maintenant: new Date(T0 + 60_000) })).toMatchObject({ statut: 'attente', motif: 'inconnu' });
    expect(decider(interpreterReponse(200, { statut: 'inconnu' }), { creeLe: cree, echecs: 0, maintenant: new Date(T0 + 15 * 86_400_000) })).toMatchObject({ statut: 'abandonne', motif: 'inconnu' });
    expect(decider(interpreterReponse(401, null), { creeLe: cree, echecs: 0 })).toMatchObject({ statut: 'attente', motif: 'echec' });
    expect(decider(interpreterReponse(0, null), { creeLe: cree, echecs: ECHECS_MAX - 1 })).toMatchObject({ statut: 'abandonne', motif: 'echec' });
    expect(decider(interpreterReponse(400, null), { creeLe: cree, echecs: 0 })).toMatchObject({ statut: 'abandonne', motif: 'format' });
    expect(decider(interpreterReponse(413, null), { creeLe: cree, echecs: 0 })).toMatchObject({ statut: 'abandonne', motif: 'refus_taille' });
  });
  it('après un renvoi manuel, les quatorze jours repartent de la relance', () => {
    const relance = new Date(T0 + 20 * 86_400_000);
    expect(decider({ sort: 'inconnu' }, { creeLe: relance, echecs: 0, maintenant: new Date(relance.getTime() + 86_400_000) }).statut).toBe('attente');
  });
});

describe('titulaire de plusieurs comptes', () => {
  const A = '00000000-0000-4000-a000-00000000000a', B = '00000000-0000-4000-a000-00000000000b', C = '00000000-0000-4000-a000-00000000000c';
  it('un seul compte : pas besoin de choisir', () => {
    expect(choisirCompte([A], undefined)).toEqual({ ok: true, organisation: A });
    expect(choisirCompte([A], A)).toEqual({ ok: true, organisation: A });
  });
  it('plusieurs comptes : il faut dire lequel, on ne devine pas', () => {
    expect(choisirCompte([A, B], undefined)).toEqual({ ok: false, motif: 'choisir' });
    expect(choisirCompte([A, B], null)).toEqual({ ok: false, motif: 'choisir' });
    expect(choisirCompte([A, B], B)).toEqual({ ok: true, organisation: B });
  });
  it('un compte dont on n’est pas titulaire ne se relie pas, même en le nommant', () => {
    expect(choisirCompte([A, B], C)).toEqual({ ok: false, motif: 'pas_titulaire' });
    expect(choisirCompte([], A)).toEqual({ ok: false, motif: 'titulaire' });
    expect(choisirCompte([], undefined)).toEqual({ ok: false, motif: 'titulaire' });
  });
});

describe('envoi signé', () => {
  it('signe le corps exact, avec le même format que Signabail', async () => {
    let vu: { url: string; entete: string; corps: string } | null = null;
    const faux = async (url: string, init: { headers: Record<string, string>; body: string }) => {
      vu = { url, entete: init.headers['X-Partenaire-Signature'], corps: init.body };
      return { status: 200, json: async () => ({ statut: 'recu' }) };
    };
    const r = await poster('https://quittancio.example/api/liaison', 'documents', SECRET, '{"a":1}', { fetch: faux, maintenant: T0 });
    expect(r).toEqual({ http: 200, corps: { statut: 'recu' } });
    expect(vu!.url).toBe('https://quittancio.example/api/liaison/documents');
    expect(await verifier(SECRET, vu!.corps, vu!.entete, T0 + 1000)).toBe('valide');
    expect(await verifier('autre-secret', vu!.corps, vu!.entete, T0 + 1000)).toBe('fausse');
    expect(await verifier(SECRET, '{"a":2}', vu!.entete, T0 + 1000)).toBe('fausse');
  });
  it('une panne réseau ou une réponse illisible ne lève jamais', async () => {
    const panne = async () => { throw new Error('réseau'); };
    expect(await poster('https://q.example', 'relier', SECRET, '{}', { fetch: panne })).toEqual({ http: 0, corps: null });
    const vide = async () => ({ status: 503, json: async () => { throw new Error('pas du json'); } });
    expect(await poster('https://q.example', 'relier', SECRET, '{}', { fetch: vide })).toEqual({ http: 503, corps: null });
  });
});
