import { describe, expect, it } from 'vitest';
import { alerteNumero, champsCompteur, ERREUR_INDEX, lireNombre, type SaisieCompteur } from './compteurs';

const saisie = (plus: Partial<SaisieCompteur> = {}): SaisieCompteur => ({ absent: false, collectif: false, verifie: false, numero: '09 458 123 456 78', double_tarif: false, index_1: '18432', index_2: '', emplacement: 'Placard de l’entrée', ...plus });

describe('saisie d’un compteur', () => {
  it('un index illisible ne fait perdre ni le numéro ni l’emplacement', () => {
    const r = champsCompteur(saisie({ index_1: 'abc' }));
    expect(r.erreurs).toEqual({ index_1: ERREUR_INDEX });
    expect(r.champs).toMatchObject({ numero: '09 458 123 456 78', emplacement: 'Placard de l’entrée', absent: false });
    // Le champ en erreur n'est pas envoyé : la dernière valeur valide reste en place.
    expect('index_1' in r.champs).toBe(false);
  });
  it('chaque index se valide seul, en double tarif', () => {
    const r = champsCompteur(saisie({ double_tarif: true, index_1: '18 432,5', index_2: 'x' }));
    expect(r.erreurs).toEqual({ index_2: ERREUR_INDEX });
    expect(r.champs.index_1).toBe(18432.5);
    expect('index_2' in r.champs).toBe(false);
  });
  it('tout est valide : tout est enregistré', () => {
    expect(champsCompteur(saisie({ double_tarif: true, index_1: '18432', index_2: '9877,25' }))).toEqual({ erreurs: {},
      champs: { absent: false, collectif: false, verifie: false, numero: '09 458 123 456 78', double_tarif: true, emplacement: 'Placard de l’entrée', index_1: 18432, index_2: 9877.25 } });
  });
  it('compteur déclaré absent : les index sont remis à vide, sans erreur même s’ils étaient illisibles', () => {
    expect(champsCompteur(saisie({ absent: true, index_1: 'abc' }))).toEqual({ erreurs: {}, champs: { absent: true, collectif: false, verifie: false, numero: null, double_tarif: false, emplacement: 'Placard de l’entrée', index_1: null, index_2: null } });
  });
  it('index vide : accepté (il sera réclamé par les contrôles), jamais transformé en zéro', () => {
    expect(champsCompteur(saisie({ index_1: ' ' })).champs.index_1).toBeNull();
  });
});

describe('nombres saisis à la française', () => {
  it('accepte la virgule, le point et les espaces de milliers', () => {
    expect(lireNombre('214,5')).toBe(214.5);
    expect(lireNombre('214.5')).toBe(214.5);
    expect(lireNombre('18 432')).toBe(18432);
    expect(lireNombre('18 432,125')).toBe(18432.125);
    expect(lireNombre('')).toBeNull();
  });
  it('refuse ce qui n’est pas un nombre', () => {
    for (const v of ['abc', '12,3,4', '-5', '1e3', '12,3456']) expect(Number.isNaN(lireNombre(v) as number), v).toBe(true);
  });
});

describe('PDL et PCE', () => {
  it('14 chiffres : reconnu', () => {
    expect(alerteNumero('electricite', '09458123456789')).toEqual({ ton: 'ok', texte: 'PDL reconnu : 14 chiffres.' });
    expect(alerteNumero('gaz', '0945 8123 4567 89')).toEqual({ ton: 'ok', texte: 'PCE reconnu : 14 chiffres.' });
  });
  it('13, 15 ou 16 chiffres : sans doute mal recopié, on le signale sans bloquer', () => {
    expect(alerteNumero('electricite', '0945812345678')?.ton).toBe('alerte');
    expect(alerteNumero('gaz', '094581234567890')?.texte).toContain('celui-ci en a 15');
  });
  it('un numéro de compteur (lettres, ou bien plus court) et les autres énergies ne déclenchent rien', () => {
    expect(alerteNumero('electricite', 'E12-0945')).toBeNull();
    expect(alerteNumero('electricite', '021876543210')).toBeNull();
    expect(alerteNumero('eau_froide', '0945812345678')).toBeNull();
    expect(alerteNumero('electricite', '')).toBeNull();
  });
});
