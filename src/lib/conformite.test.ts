// Lot 1 des corrections du test complet : conformité (parties, mandataire, dates, reprise à la sortie).
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { carteProValide, controler, ecrireCartePro, jourParis, siretValide, type DonneesControle } from './controles';
import { clesDepuisEntree, entreesReprenables, inventaireDepuisEntree, libelleEntree, partiesDeDepart } from './edl';

const MAINTENANT = new Date('2026-11-30T10:00:00+01:00');
const base = (plus: Partial<DonneesControle> = {}): DonneesControle => ({
  type: 'entrant', meuble: false, sansCompteurs: true, entreeConnue: false, dateEdl: '2026-11-30T11:00:00.000Z',
  parties: [
    { role: 'bailleur', nom: 'Vidal', prenom: 'Claire', adresse: '1 rue A, 34500 Béziers', nouvelle_adresse: null, represente_id: null },
    { role: 'locataire', nom: 'Marty', prenom: 'Hugo', nouvelle_adresse: null, represente_id: null },
  ],
  pieces: [{ id: 'p1', nom: 'Garage' }], elements: [{ id: 'el1', piece_id: 'p1', libelle: 'Sol', etat: 'bon', observations: null }],
  compteurs: [], cles: [{ nombre: 1, destination: 'Porte' }], inventaire: [], photos: [{ element_id: null, compteur_type: null, objet: 'cles' }], ...plus,
});
const bloquants = (d: DonneesControle) => controler(d, MAINTENANT).filter((a) => a.niveau === 'bloquant').map((a) => a.message);
const conseils = (d: DonneesControle) => controler(d, MAINTENANT).filter((a) => a.niveau === 'conseil').map((a) => a.message);
const COMPTE = { nom: 'Agence ZZREC', adresse: '40 rue Française 34500 Béziers', siret: '732 829 320 00074', carteProNumero: 'CPI 3402 2018 000 030 123', carteProCci: 'Hérault' };

describe('bailleur et mandataire selon le type de compte', () => {
  it('particulier et SCI : le compte est le bailleur', () => {
    for (const type of ['particulier', 'sci'] as const) {
      const p = partiesDeDepart('e', { ...COMPTE, type }, { bailleur: 'b', mandataire: 'm' });
      expect(p).toHaveLength(1);
      expect(p[0]).toMatchObject({ role: 'bailleur', nom: 'Agence ZZREC', adresse: COMPTE.adresse, doit_signer: true });
    }
  });
  it('professionnel : la société est le mandataire du bailleur, et le bailleur reste à saisir', () => {
    const p = partiesDeDepart('e', { ...COMPTE, type: 'pro' }, { bailleur: 'b', mandataire: 'm' });
    expect(p.map((x) => x.role)).toEqual(['bailleur', 'mandataire_bailleur']);
    expect(p[0]).toMatchObject({ id: 'b', nom: '', adresse: null, doit_signer: false });
    expect(p[1]).toMatchObject({ id: 'm', nom: 'Agence ZZREC', represente_id: 'b', doit_signer: true, siret: '73282932000074', carte_pro_numero: 'CPI 3402 2018 000 030 123', carte_pro_cci: 'Hérault', personne_morale: true });
  });
  it('les contrôles bloquent tant que le bailleur (le propriétaire) n’est pas identifié', () => {
    const parties = partiesDeDepart('e', { ...COMPTE, type: 'pro' }, { bailleur: 'b', mandataire: 'm' }).map((p) => ({ ...p, nouvelle_adresse: null, represente_id: 'represente_id' in p ? (p.represente_id as string) : null }));
    const d = base({ parties: [...parties, { role: 'locataire', nom: 'Marty', prenom: 'Hugo', nouvelle_adresse: null, represente_id: null }] });
    expect(bloquants(d)).toEqual(expect.arrayContaining(['Le bailleur n’est pas identifié.', 'Une partie n’a pas de nom.']));
    d.parties[0] = { ...d.parties[0], nom: 'Durand', prenom: 'Paul', adresse: '3 rue B, 34000 Montpellier' };
    expect(bloquants(d)).toEqual([]);
  });
});

describe('mentions du mandataire professionnel', () => {
  it('SIRET : quatorze chiffres et clé de contrôle (Luhn)', () => {
    expect(siretValide('732 829 320 00074')).toBe(true);
    expect(siretValide('73282932000074')).toBe(true);
    for (const faux of ['73282932000075', '7328293200007', '11111111111111', 'abcdefghijklmn', '']) expect(siretValide(faux), faux).toBe(false);
  });
  it('carte professionnelle : CPI puis 4, 4 et 9 chiffres', () => {
    for (const bon of ['CPI 3402 2018 000 030 123', 'CPI34022018000030123', 'cpi 3402 2018 000030123', 'CPI-3402-2018-000-030-123']) expect(carteProValide(bon), bon).toBe(true);
    for (const faux of ['CPIXXXXXXXX', 'CPI', 'CPI 3402 2018 000 030 12', 'CPI 3402 2018 000 030 1234', '3402 2018 000 030 123', 'CPI 34O2 2018 000 030 123', '']) expect(carteProValide(faux), faux).toBe(false);
    expect(ecrireCartePro('cpi34022018000030123')).toBe('CPI 3402 2018 000 030 123');
    expect(ecrireCartePro('CPIXXXXXXXX')).toBe('CPIXXXXXXXX');
  });
  it('une mention saisie doit avoir la bonne forme ; la carte va avec sa CCI', () => {
    const avec = (m: Record<string, unknown>) => base({ parties: [...base().parties, { role: 'mandataire_bailleur', nom: 'Agence ZZREC', adresse: '40 rue Française', nouvelle_adresse: null, represente_id: 'b', ...m }] });
    expect(bloquants(avec({ siret: '73282932000074', carte_pro_numero: 'CPI 3402 2018 000 030 123', carte_pro_cci: 'Hérault' }))).toEqual([]);
    expect(bloquants(avec({ siret: '123' }))).toEqual(['Agence ZZREC : le SIRET n’est pas valide (14 chiffres).']);
    expect(bloquants(avec({ carte_pro_numero: 'CPIXXXXXXXX', carte_pro_cci: 'Hérault' }))).toEqual(['Agence ZZREC : le numéro de carte professionnelle n’a pas la forme attendue (CPI suivi de 17 chiffres).']);
    expect(bloquants(avec({ carte_pro_numero: 'CPI 3402 2018 000 030 123' }))).toEqual(['Agence ZZREC : indiquez la CCI qui a délivré la carte professionnelle.']);
    // Un proche peut représenter le bailleur : sans mention, un simple rappel.
    expect(bloquants(avec({}))).toEqual([]);
    expect(conseils(avec({}))).toEqual([expect.stringContaining('SIRET et sa carte professionnelle')]);
  });
});

describe('contrôles de date', () => {
  it('une date dans le futur bloque (ni finalisation, ni signature)', () => {
    expect(bloquants(base({ dateEdl: '2026-12-02T11:00:00.000Z' }))).toEqual(['L’état des lieux est daté du 02/12/2026, dans le futur : il ne peut être ni finalisé ni signé avant ce jour.']);
    expect(bloquants(base({ dateEdl: '2026-11-30T11:00:00.000Z' }))).toEqual([]);
  });
  it('le jour se lit à l’heure de Paris, pas en temps universel', () => {
    expect(jourParis('2026-11-30T23:30:00.000Z')).toBe('2026-12-01');
    expect(bloquants(base({ dateEdl: '2026-11-30T23:30:00.000Z' }))).toHaveLength(1);
  });
  it('plus de trente jours d’écart : une alerte qui ne bloque pas', () => {
    expect(bloquants(base({ dateEdl: '2026-10-01T11:00:00.000Z' }))).toEqual([]);
    expect(conseils(base({ dateEdl: '2026-10-01T11:00:00.000Z' }))).toEqual(['L’état des lieux est daté du 01/10/2026, il y a plus de trente jours. Vérifiez la date.']);
    expect(conseils(base({ dateEdl: '2026-11-01T11:00:00.000Z' }))).toEqual([]);
  });
  it('une sortie ne peut pas être datée avant son entrée', () => {
    const sortie = (dateEntree: string) => base({ type: 'sortant', entreeConnue: true, dateEntree, parties: base().parties.map((p) => ({ ...p, nouvelle_adresse: '9 rue C' })) });
    expect(bloquants(sortie('2026-12-05'))).toEqual(['La sortie est datée du 30/11/2026, avant l’état des lieux d’entrée (05/12/2026).']);
    expect(bloquants(sortie('2026-11-30'))).toEqual([]);
    expect(bloquants(sortie('2025-06-01'))).toEqual([]);
  });
  it('sans date transmise (anciens appels), aucun contrôle de date', () => {
    expect(controler(base({ dateEdl: undefined }), MAINTENANT)).toEqual([]);
  });
});

describe('sortie repartie d’une entrée', () => {
  it('ne propose que les entrées signées, les plus récentes d’abord', () => {
    const edl = [
      { id: 'a', type: 'entrant' as const, statut: 'brouillon' as const, date_edl: '2026-11-20' },
      { id: 'b', type: 'entrant' as const, statut: 'signe' as const, date_edl: '2026-10-01' },
      { id: 'c', type: 'entrant' as const, statut: 'termine' as const, date_edl: '2026-11-25' },
      { id: 'd', type: 'entrant' as const, statut: 'signe' as const, date_edl: '2026-11-12' },
      { id: 'e', type: 'sortant' as const, statut: 'signe' as const, date_edl: '2026-11-28' },
    ];
    expect(entreesReprenables(edl).map((x) => x.id)).toEqual(['d', 'b']);
  });
  it('le libellé porte le logement, la date et le locataire', () => {
    expect(libelleEntree({ date_edl: '2026-11-12T11:00:00.000Z', logements: { libelle: 'T2 Balances' }, locataires: 'Hugo Marty' })).toBe('T2 Balances — 12/11/2026 — Hugo Marty');
    expect(libelleEntree({ date_edl: '2026-11-12T11:00:00.000Z', logements: null, locataires: '' })).toBe('Logement — 12/11/2026 — locataire non renseigné');
  });
  it('reprend les clés : le nombre remis à l’entrée est gardé à côté du nombre restitué', () => {
    let n = 0;
    const cles = clesDepuisEntree('s', [{ id: 'k2', nature: 'badge', nombre: 1, destination: 'Accès immeuble', ordre: 1 }, { id: 'k1', nature: 'cle', nombre: 3, destination: 'Porte palière', ordre: 0 }], () => `n${++n}`);
    expect(cles).toEqual([
      { id: 'n1', edl_id: 's', nature: 'cle', nombre: 3, nombre_entree: 3, destination: 'Porte palière', ordre: 0, origine_id: 'k1' },
      { id: 'n2', edl_id: 's', nature: 'badge', nombre: 1, nombre_entree: 1, destination: 'Accès immeuble', ordre: 1, origine_id: 'k2' },
    ]);
  });
  it('une clé non rendue se note zéro sans bloquer, et l’écart est signalé', () => {
    const d = base({ type: 'sortant', entreeConnue: true, parties: base().parties.map((p) => ({ ...p, nouvelle_adresse: '9 rue C' })),
      cles: [{ nombre: 2, nombre_entree: 3, destination: 'Porte palière' }, { nombre: 0, nombre_entree: 1, destination: 'Cave' }] });
    expect(bloquants(d)).toEqual([]);
    expect(conseils(d)).toEqual(['Clés : porte palière (2 sur 3), cave (0 sur 1) non restituées en totalité. L’écart figure sur le document.']);
    // Une clé ajoutée à la sortie, sans référence à l'entrée, garde la règle habituelle.
    expect(bloquants({ ...d, cles: [{ nombre: 0, destination: 'Portail' }] })).toEqual(['Une clé n’a pas de destination ou de nombre.']);
  });
  it('reprend le mobilier : mêmes meubles et quantités, état à constater', () => {
    let n = 0;
    expect(inventaireDepuisEntree('s', [{ id: 'm1', code_decret: 'literie', libelle: 'Literie', quantite: 2, ordre: 0 }], () => `n${++n}`))
      .toEqual([{ id: 'n1', edl_id: 's', code_decret: 'literie', libelle: 'Literie', quantite: 2, etat: null, observations: null, ordre: 0, origine_id: 'm1' }]);
  });
  it('carte « Parties » : la nouvelle adresse manquante est bien un manque des parties', () => {
    const d = base({ type: 'sortant', entreeConnue: true });
    expect(controler(d, MAINTENANT).filter((a) => a.niveau === 'bloquant' && a.vers === 'parties').map((a) => a.message)).toEqual(['Sortie : la nouvelle adresse du locataire est obligatoire.']);
  });
});
