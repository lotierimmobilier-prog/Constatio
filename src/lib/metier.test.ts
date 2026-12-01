import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { ABSENCE_COMPTEUR, controler, estASignaler, type DonneesControle } from './controles';
import { bilan, messageDelai, montantRetenu, pctAffiche, recalculer, vetustePct, type Retenue } from './decompte';
import { avancement } from './edl';
import { CHOIX_ETATS, MODELES_LOGEMENT, PIECES_TYPES, nomPieceUnique, peutManquer, pieceType, placerPiece } from './trame';

describe('modèle des pièces', () => {
  it('ne propose chaque élément qu’à un seul endroit d’un logement', () => {
    for (const m of MODELES_LOGEMENT) {
      const ou = new Map<string, string[]>();
      for (const p of m.pieces) for (const e of pieceType(p.type).elements)
        if (['vmc', 'interphone', 'digicode', 'bal'].includes(e.id)) ou.set(e.id, [...new Set([...(ou.get(e.id) ?? []), p.type])]);
      for (const [element, types] of ou) expect(types, `${m.id} : ${element}`).toHaveLength(1);
    }
    const equipements = pieceType('equipements').elements.map((e) => e.id);
    expect(equipements).toContain('vmc');
    expect(equipements).toContain('interphone');
    // Boîte aux lettres et digicode se décrivent avec les clés et moyens d'accès.
    expect(equipements).not.toContain('bal');
    expect(equipements).not.toContain('digicode');
    expect(PIECES_TYPES.find((p) => p.id === 'entree')!.elements.map((e) => e.id)).not.toContain('interphone');
  });
  it('offre un sixième choix « Absent / Sans objet »', () => {
    expect(CHOIX_ETATS.map((x) => x.court)).toEqual(['N', 'B', 'U', 'M', 'HS', 'Abs.']);
    expect(CHOIX_ETATS[5]).toMatchObject({ id: 'sans_objet', label: 'Absent / Sans objet' });
  });
  it('ne solde jamais d’office ce qui peut ne pas exister', () => {
    for (const c of ['detecteur_gaz', 'clim', 'fibre', 'interphone', 'vmc', 'baignoire', 'hotte']) expect(peutManquer(c), c).toBe(true);
    for (const c of ['sol', 'murs', 'plafond', 'daaf', 'tableau', 'porte']) expect(peutManquer(c), c).toBe(false);
  });
  it('numérote une pièce dont le nom existe déjà', () => {
    expect(nomPieceUnique('Chambre', ['Entrée', 'Séjour'])).toBe('Chambre');
    expect(nomPieceUnique('Chambre', ['Chambre'])).toBe('Chambre 2');
    expect(nomPieceUnique('chambre', ['Chambre', 'Chambre 2'])).toBe('chambre 3');
    expect(nomPieceUnique('Chambre 2', ['Chambre 1', 'Chambre 2'])).toBe('Chambre 3');
  });
  it('range une pièce ajoutée avant « Équipements et sécurité »', () => {
    const pieces = [{ id: 'a', ordre: 0, type_piece: 'entree' }, { id: 'b', ordre: 1, type_piece: 'wc' }, { id: 'c', ordre: 2, type_piece: 'equipements' }];
    expect(placerPiece(pieces, 'chambre')).toEqual({ ordre: 2, decalages: [{ id: 'c', ordre: 3 }] });
    expect(placerPiece(pieces.slice(0, 2), 'chambre')).toEqual({ ordre: 2, decalages: [] });
    expect(placerPiece([], 'chambre')).toEqual({ ordre: 0, decalages: [] });
  });
});

describe('vétusté', () => {
  const ligne = { id: 'g', categorie: 'x', libelle: 'Peinture', duree_vie_ans: 7, franchise_ans: 0, part_residuelle_pct: 10, ordre: 0 };
  it('calcule sur le taux exact et n’arrondit qu’au centime, à la fin', () => {
    const pct = vetustePct(ligne, 3); // 3/7 × 90 = 38,571428… %
    expect(pct).toBeCloseTo(38.571428, 5);
    expect(montantRetenu(100_000, pct)).toBe(61_429); // 614,29 € — et non 614,30 €
    const r = recalculer({ id: 'r', edl_id: 'e', element_id: null, libelle: 'Peinture', montant_devis_cents: 100_000, ligne_grille_id: 'g', age_ans: 3, vetuste_pct: 0, montant_retenu_cents: 0 } as Retenue, [ligne]);
    expect(r.montant_retenu_cents).toBe(61_429);
    expect(r.vetuste_pct).toBe(38.57); // affiché à deux décimales, jamais réutilisé pour calculer
    expect(pctAffiche(pct)).toBe(38.57);
  });
  it('respecte la franchise et la part résiduelle', () => {
    expect(vetustePct({ duree_vie_ans: 10, franchise_ans: 2, part_residuelle_pct: 20 }, 2)).toBe(0);
    expect(vetustePct({ duree_vie_ans: 10, franchise_ans: 2, part_residuelle_pct: 20 }, 30)).toBe(80);
  });
});

describe('délai de restitution du dépôt (art. 22)', () => {
  const jour = (j: string) => j;
  it('n’annonce aucune échéance tant que le dépôt n’est pas saisi', () => {
    const m = messageDelai(bilan(0, [], 0, '2026-11-30', 0), jour);
    expect(m).toMatch(/Saisissez le montant du dépôt/);
    expect(m).not.toMatch(/2026|mois/);
  });
  it('un mois si la sortie est conforme, deux mois sinon : un seul message', () => {
    expect(messageDelai(bilan(80_000, [], 0, '2026-11-30', 0), jour)).toMatch(/2026-12-30 : un mois/);
    expect(messageDelai(bilan(80_000, [], 0, '2026-11-30', 2), jour)).toMatch(/2027-01-30 : deux mois/);
    expect(messageDelai(bilan(80_000, [{ montant_retenu_cents: 5_000 }], 0, '2026-11-30', 0), jour)).toMatch(/deux mois/);
  });
});

describe('sortie : seules les dégradations depuis l’entrée sont à signaler', () => {
  it('un élément déjà mauvais à l’entrée et inchangé ne compte pas', () => {
    expect(estASignaler({ etat: 'mauvais', etat_entree: 'mauvais' })).toBe(false);
    expect(estASignaler({ etat: 'mauvais', etat_entree: 'hors_service' })).toBe(false);
    expect(estASignaler({ etat: 'hors_service', etat_entree: 'mauvais' })).toBe(true);
    expect(estASignaler({ etat: 'mauvais', etat_entree: 'bon' })).toBe(true);
    expect(estASignaler({ etat: 'mauvais' })).toBe(true); // entrée : rien à comparer
    expect(estASignaler({ etat: 'usage', etat_entree: 'neuf' })).toBe(false);
    expect(avancement([{ etat: 'mauvais', etat_entree: 'mauvais' }, { etat: 'mauvais', etat_entree: 'bon' }, { etat: 'bon' }, { etat: null }])).toEqual({ total: 4, faits: 3, aSignaler: 1 });
  });
  it('et ne déclenche ni « sans observation » ni « sans photo »', () => {
    const d: DonneesControle = {
      type: 'sortant', meuble: false, sansCompteurs: true, entreeConnue: true,
      parties: [], pieces: [{ id: 'p', nom: 'Séjour' }], compteurs: [], cles: [], inventaire: [], photos: [],
      elements: [
        { id: '1', piece_id: 'p', libelle: 'Sol', etat: 'mauvais', observations: null, etat_entree: 'mauvais' },
        { id: '2', piece_id: 'p', libelle: 'Murs', etat: 'mauvais', observations: null, etat_entree: 'bon' },
      ],
    };
    const conseils = controler(d).filter((a) => a.niveau === 'conseil' && a.vers === 'pieces/p').map((a) => a.message);
    expect(conseils).toHaveLength(2);
    for (const m of conseils) { expect(m).toContain('murs'); expect(m).not.toContain('sol'); }
  });
});

describe('compteurs', () => {
  it('garde, pour le document, l’intitulé d’absence choisi à l’écran', () => {
    expect(ABSENCE_COMPTEUR.gaz).toBe('Pas de gaz dans le logement');
    expect(ABSENCE_COMPTEUR.eau_chaude).toMatch(/^Pas de compteur d’eau chaude \(ballon/);
    expect(ABSENCE_COMPTEUR.electricite).toBe('Pas de compteur individuel');
  });
});

import { enCoursDePhrase, photosObligatoires } from './controles';
import { nommerLocataires } from './edl';

describe('ergonomie', () => {
  it('met une initiale en minuscule sans toucher aux unités ni aux sigles', () => {
    expect(enCoursDePhrase('Réfrigérateur et congélateur (−6 °C au plus)')).toBe('réfrigérateur et congélateur (−6 °C au plus)');
    expect(enCoursDePhrase('VMC / aération')).toBe('VMC / aération');
    expect(enCoursDePhrase('Sol')).toBe('sol');
  });
  it('annonce les photos obligatoires dès le début de la visite', () => {
    const d: DonneesControle = {
      type: 'entrant', meuble: false, sansCompteurs: false, entreeConnue: false, parties: [], pieces: [], cles: [], inventaire: [],
      compteurs: [{ type: 'gaz', absent: true, index_1: null, index_2: null, double_tarif: false, numero: null }],
      elements: [{ id: 'd', piece_id: 'p', libelle: 'Détecteur de fumée', categorie: 'daaf', etat: null, observations: null }, { id: 'v', piece_id: 'p', libelle: 'VMC', categorie: 'vmc', etat: 'sans_objet', observations: null }],
      photos: [{ element_id: null, compteur_type: 'electricite' }],
    };
    const p = photosObligatoires(d);
    expect(p.map((x) => x.libelle)).toEqual(['Compteurs', 'Trousseau de clés', 'Détecteur de fumée']); // VMC déclarée absente : rien à photographier
    expect(p[0]).toMatchObject({ faite: false, detail: 'une photo par compteur relevé (1 sur 3)' });
    expect(p.every((x) => !x.faite)).toBe(true);
    d.photos.push({ element_id: 'd', compteur_type: null }, { element_id: null, compteur_type: null, objet: 'cles' });
    expect(photosObligatoires(d).filter((x) => x.faite).map((x) => x.libelle)).toEqual(['Trousseau de clés', 'Détecteur de fumée']);
    expect(photosObligatoires({ ...d, sansCompteurs: true }).map((x) => x.libelle)).not.toContain('Compteurs');
  });
  it('titre une carte par le nom des locataires', () => {
    expect(nommerLocataires([{ role: 'bailleur', prenom: 'Claire', nom: 'Vidal', ordre: 0 }, { role: 'locataire', prenom: 'Léa', nom: 'Marty', ordre: 2 }, { role: 'locataire', prenom: 'Hugo', nom: 'Marty', ordre: 1 }])).toBe('Hugo Marty, Léa Marty');
    expect(nommerLocataires([{ role: 'bailleur', prenom: '', nom: 'Vidal', ordre: 0 }])).toBe('');
  });
});

import { phrasesTypes } from './phrases';
import { typeDepuisNom } from './trame';
describe('ajouts du 1er décembre', () => {
  it('propose « Vitre sale » pour les fenêtres', () => {
    expect(phrasesTypes('fenetres')[0]).toBe('Vitre sale');
    expect(phrasesTypes('fenetres')).toContain('Vitrage fêlé');
    expect(phrasesTypes('porte')).not.toContain('Vitre sale');
  });
  it('offre la pièce « Grenier / combles »', () => {
    expect(pieceType('grenier').label).toBe('Grenier / combles');
    expect(typeDepuisNom('Combles aménagés')).toBe('grenier');
    expect(typeDepuisNom('Grenier')).toBe('grenier');
  });
  it('prévoit les WC dans la salle de bain et la salle d’eau, sans les noter d’office', () => {
    for (const piece of ['sdb', 'salle_eau']) expect(pieceType(piece).elements.map((e) => e.id)).toContain('wc');
    expect(peutManquer('wc')).toBe(true);
  });
});
