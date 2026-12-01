// Saisie d'un compteur : chaque champ se valide seul. Un index illisible n'empêche pas d'enregistrer
// le numéro, l'emplacement ou les cases cochées : seul le champ en erreur attend sa correction.
// Fichier pur (aucun accès à l'appareil) : testé tel quel.
export interface SaisieCompteur {
  absent: boolean; collectif: boolean; verifie: boolean; numero: string; double_tarif: boolean; index_1: string; index_2: string; emplacement: string;
}

/** « 18 432,5 » ou « 18432.5 » → nombre ; vide → null ; illisible → NaN. La virgule française est acceptée. */
export function lireNombre(saisie: string, decimales = 3): number | null {
  const v = saisie.replace(/[\s  ]/g, '').replace(',', '.');
  if (!v) return null;
  return new RegExp(`^\\d+(\\.\\d{1,${decimales}})?$`).test(v) ? Number(v) : NaN;
}

export const ERREUR_INDEX = 'L’index doit être un nombre, par exemple 18432 ou 214,5.';

/**
 * Ce qui peut être enregistré, et ce qui doit être corrigé.
 * Un champ en erreur est absent de `champs` : sa dernière valeur valide reste en place, rien d'autre n'est perdu.
 */
export function champsCompteur(l: SaisieCompteur): { champs: Record<string, unknown>; erreurs: { index_1?: string; index_2?: string } } {
  const erreurs: { index_1?: string; index_2?: string } = {};
  const champs: Record<string, unknown> = {
    absent: l.absent, collectif: !l.absent && l.collectif, verifie: !l.absent && !l.collectif && l.verifie,
    numero: l.absent ? null : l.numero.trim() || null, double_tarif: !l.absent && l.double_tarif, emplacement: l.emplacement.trim() || null,
  };
  if (l.absent) { champs.index_1 = null; champs.index_2 = null; return { champs, erreurs }; }
  const i1 = lireNombre(l.index_1);
  if (Number.isNaN(i1)) erreurs.index_1 = ERREUR_INDEX; else champs.index_1 = i1;
  if (!l.double_tarif) champs.index_2 = null;
  else { const i2 = lireNombre(l.index_2); if (Number.isNaN(i2)) erreurs.index_2 = ERREUR_INDEX; else champs.index_2 = i2; }
  return { champs, erreurs };
}

/**
 * Le champ « numéro » reçoit soit le numéro du compteur, soit le point de livraison d'électricité (PDL) ou le point de
 * comptage du gaz (PCE), qui comptent tous deux 14 chiffres. Une suite de chiffres presque de cette longueur est sans
 * doute un PDL ou un PCE mal recopié : on le signale, sans bloquer.
 */
export function alerteNumero(type: string, numero: string): { ton: 'ok' | 'alerte'; texte: string } | null {
  if (type !== 'electricite' && type !== 'gaz') return null;
  const nom = type === 'electricite' ? 'PDL' : 'PCE';
  const chiffres = numero.replace(/[\s.\- ]/g, '');
  if (!/^\d+$/.test(chiffres)) return null;
  if (chiffres.length === 14) return { ton: 'ok', texte: `${nom} reconnu : 14 chiffres.` };
  if (chiffres.length === 13 || chiffres.length === 15 || chiffres.length === 16)
    return { ton: 'alerte', texte: `Un ${nom} compte 14 chiffres : celui-ci en a ${chiffres.length}. Vérifiez-le ; s’il s’agit du numéro du compteur, ignorez ce message.` };
  return null;
}
