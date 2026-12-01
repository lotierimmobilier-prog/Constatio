import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { dimensionsCibles, empreinte, lieuPhoto } from './photos';

describe('photos', () => {
  it('réduit le plus grand côté à 1600 px en gardant les proportions', () => {
    expect(dimensionsCibles(4000, 3000)).toEqual({ largeur: 1600, hauteur: 1200 });
    expect(dimensionsCibles(3000, 4000)).toEqual({ largeur: 1200, hauteur: 1600 });
    expect(dimensionsCibles(4032, 2268)).toEqual({ largeur: 1600, hauteur: 900 });
  });
  it('n’agrandit jamais une petite image', () => {
    expect(dimensionsCibles(800, 600)).toEqual({ largeur: 800, hauteur: 600 });
    expect(dimensionsCibles(1600, 1600)).toEqual({ largeur: 1600, hauteur: 1600 });
  });
  it('calcule l’empreinte SHA-256 du fichier', async () => {
    expect(await empreinte(new Blob(['abc']))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await empreinte(new Blob(['abd']))).not.toBe(await empreinte(new Blob(['abc'])));
  });
  it('affiche la position avec sa précision, ou rien', () => {
    expect(lieuPhoto({ latitude: 43.344231, longitude: 3.215812, precision_m: 12 })).toBe('43.34423, 3.21581 (± 12 m)');
    expect(lieuPhoto({ latitude: null, longitude: null, precision_m: null })).toBeNull();
  });
});

import { cheminDocument, sansCopie } from './photos';
describe('copies allégées pour le document', () => {
  it('range la copie d’une photo dans le dossier « doc » de son état des lieux', () => {
    expect(cheminDocument('org', 'edl', 'ph1')).toBe('org/edl/doc/ph1.jpg');
  });
  it('ne refait que les copies manquantes', () => {
    expect(sansCopie([{ id: 'a' }, { id: 'b' }, { id: 'c' }], ['a.jpg', 'c.jpg']).map((p) => p.id)).toEqual(['b']);
    expect(sansCopie([{ id: 'a' }], [])).toHaveLength(1);
  });
});

import { pourcentageGeneration } from './document';
describe('avancement de la génération', () => {
  it('suit les photos de 5 à 70 %, puis l’assemblage jusqu’à 97 % au plus', () => {
    expect(pourcentageGeneration({ phase: 'photos', faites: 0, total: 208 })).toBe(5);
    expect(pourcentageGeneration({ phase: 'photos', faites: 104, total: 208 })).toBe(38);
    expect(pourcentageGeneration({ phase: 'photos', faites: 208, total: 208 })).toBe(70);
    expect(pourcentageGeneration({ phase: 'photos', faites: 0, total: 0 })).toBe(70);
    expect(pourcentageGeneration({ phase: 'assemblage', photos: 208, ecouleMs: 0 })).toBe(70);
    const milieu = pourcentageGeneration({ phase: 'assemblage', photos: 208, ecouleMs: 15_000 });
    expect(milieu).toBeGreaterThan(80);
    expect(milieu).toBeLessThan(97);
    // Tant que le serveur n'a pas répondu, jamais 100 %.
    expect(pourcentageGeneration({ phase: 'assemblage', photos: 208, ecouleMs: 600_000 })).toBe(97);
  });
  it('ne recule jamais', () => {
    let avant = 0;
    for (let t = 0; t <= 60_000; t += 400) { const p = pourcentageGeneration({ phase: 'assemblage', photos: 50, ecouleMs: t }); expect(p).toBeGreaterThanOrEqual(avant); avant = p; }
  });
});
