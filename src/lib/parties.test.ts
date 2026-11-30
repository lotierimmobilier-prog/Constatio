// Lot 2 (enregistrement champ par champ) et validation des parties.
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { dateComplete } from '../components/ChampDate';
import { erreurChamp } from '../pages/app/EdlParties';
import { controler, telephoneValide, type DonneesControle } from './controles';

const MAINTENANT = new Date('2026-11-30T10:00:00+01:00');
const base = (parties: DonneesControle['parties']): DonneesControle => ({
  type: 'entrant', meuble: false, sansCompteurs: true, entreeConnue: false, dateEdl: '2026-11-30T11:00:00.000Z', parties,
  pieces: [{ id: 'p1', nom: 'Garage' }], elements: [{ id: 'el1', piece_id: 'p1', libelle: 'Sol', etat: 'bon', observations: null }],
  compteurs: [], cles: [{ nombre: 1, destination: 'Porte' }], inventaire: [], photos: [{ element_id: null, compteur_type: null, objet: 'cles' }],
});
const B = { role: 'bailleur', nom: 'Vidal', prenom: 'Claire', adresse: '1 rue A', nouvelle_adresse: null, represente_id: null };
const L = { role: 'locataire', nom: 'Marty', prenom: 'Hugo', nouvelle_adresse: null, represente_id: null };

describe('champ quitté : contrôlé seul', () => {
  const physique = { physique: true, exigePrenom: true };
  it('nom obligatoire ; prénom obligatoire pour une personne, pas pour une société', () => {
    expect(erreurChamp('nom', '  ')).toBe('Indiquez le nom, ou la dénomination de la société.');
    expect(erreurChamp('nom', 'Vidal')).toBeNull();
    expect(erreurChamp('prenom', '', physique)).toBe('Indiquez le prénom, ou cochez « Société ».');
    expect(erreurChamp('prenom', 'Claire', physique)).toBeNull();
    expect(erreurChamp('prenom', '', { physique: false, exigePrenom: true })).toBeNull();
    // Un mandataire peut n'avoir qu'une dénomination.
    expect(erreurChamp('prenom', '', { physique: true, exigePrenom: false })).toBeNull();
  });
  it('e-mail, téléphone, SIRET, carte : vides acceptés, mal formés refusés', () => {
    for (const c of ['email', 'telephone', 'siret', 'carte']) expect(erreurChamp(c, ''), c).toBeNull();
    expect(erreurChamp('email', 'pas-une-adresse')).not.toBeNull();
    expect(erreurChamp('telephone', '12345')).not.toBeNull();
    expect(erreurChamp('siret', '12345678901234')).not.toBeNull();
    expect(erreurChamp('carte', 'CPIXXXXXXXX')).not.toBeNull();
    expect(erreurChamp('carte', 'CPI 3402 2018 000 030 123')).toBeNull();
  });
});

describe('téléphone', () => {
  it('formats français et internationaux', () => {
    for (const bon of ['06 12 34 56 78', '0612345678', '06.12.34.56.78', '04-67-11-28-31', '+33 6 12 34 56 78', '+33612345678', '0033612345678', '+44 20 7946 0958', '+1 (415) 555-0132']) expect(telephoneValide(bon), bon).toBe(true);
    for (const faux of ['12345', '06 12 34 56', 'zéro six', '+33', '061234567890123456']) expect(telephoneValide(faux), faux).toBe(false);
  });
});

describe('contrôles des parties', () => {
  const messages = (p: DonneesControle['parties'], niveau: 'bloquant' | 'conseil') => controler(base(p), MAINTENANT).filter((a) => a.niveau === niveau).map((a) => a.message);
  it('personne physique sans prénom : bloquant ; société ou partie ancienne : non', () => {
    expect(messages([{ ...B, prenom: '', personne_morale: false }, L], 'bloquant')).toEqual(['Vidal : le prénom manque (ou cochez « Société » s’il ne s’agit pas d’une personne).']);
    expect(messages([{ ...B, prenom: '', personne_morale: true }, L], 'bloquant')).toEqual([]);
    // Partie créée avant cette règle (ou reçue d'un bail) : la question n'a pas été posée, on ne bloque pas après coup.
    expect(messages([{ ...B, prenom: '' }, L], 'bloquant')).toEqual([]);
    expect(messages([{ ...B, prenom: '', personne_morale: null }, { ...L, prenom: '', personne_morale: false }], 'bloquant')).toEqual(['Marty : le prénom manque (ou cochez « Société » s’il ne s’agit pas d’une personne).']);
  });
  it('même e-mail pour le bailleur et le locataire : une alerte, sans blocage', () => {
    expect(messages([{ ...B, email: 'Commun@Exemple.fr' }, { ...L, email: ' commun@exemple.fr ' }], 'conseil')).toEqual(['Le bailleur et le locataire ont la même adresse e-mail : chacun doit recevoir son exemplaire à sa propre adresse.']);
    expect(messages([{ ...B, email: 'a@exemple.fr' }, { ...L, email: 'b@exemple.fr' }], 'conseil')).toEqual([]);
    expect(messages([{ ...B, email: '' }, { ...L, email: '' }], 'conseil')).toEqual([]);
  });
  it('téléphone déjà enregistré sous une forme inconnue : signalé', () => {
    expect(messages([{ ...B, telephone: '12345' }, L], 'conseil')).toEqual(['Vidal : le numéro de téléphone n’a pas une forme reconnue.']);
  });
});

describe('date saisie au clavier', () => {
  it('une date en cours de frappe n’est pas une date complète', () => {
    // Taper « 30112026 » : le navigateur passe par 0002, 0020, 0202 avant 2026. Rien ne doit s'enregistrer avant la fin.
    for (const enCours of ['0002-11-30', '0020-11-30', '0202-11-30', '', '2026-11', '2026-13-01', '2026-02-30']) expect(dateComplete(enCours), enCours).toBe(false);
    expect(dateComplete('2026-11-30')).toBe(true);
    expect(dateComplete('2028-02-29')).toBe(true);
  });
});
