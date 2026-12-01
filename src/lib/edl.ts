import { local } from './local';
import { MODELES_LOGEMENT, pieceType, typeDepuisNom, type Etat } from './trame';

export type TypeEdl = 'entrant' | 'sortant' | 'releve';
export type StatutEdl = 'brouillon' | 'termine' | 'signe';
export type RolePartie = 'bailleur' | 'locataire' | 'mandataire_bailleur' | 'mandataire_locataire';

export const ROLES_PARTIE: Record<RolePartie, string> = { bailleur: 'Bailleur', locataire: 'Locataire', mandataire_bailleur: 'Mandataire du bailleur', mandataire_locataire: 'Mandataire du locataire' };
export const TYPES_EDL: Record<TypeEdl, string> = { entrant: 'Entrée', sortant: 'Sortie', releve: 'Relevé d’état' };
export const STATUTS_EDL: Record<StatutEdl, { libelle: string; couleur: string }> = {
  brouillon: { libelle: 'Brouillon', couleur: 'text-usage' },
  termine: { libelle: 'Terminé', couleur: 'text-mauvais' },
  signe: { libelle: 'Signé', couleur: 'text-neuf' },
};

export interface Logement {
  id: string;
  libelle: string;
  type_bien: string;
  adresse: string;
  complement: string | null;
  code_postal: string;
  ville: string;
  surface_m2: number | null;
  meuble: boolean;
}
export interface Piece {
  id: string;
  edl_id: string;
  zone: 'interieur' | 'exterieur';
  nom: string;
  type_piece: string | null;
  observations: string | null;
  ordre: number;
  origine_id: string | null;
}
export interface Element {
  id: string;
  edl_id: string;
  piece_id: string;
  categorie: string;
  libelle: string;
  nature: string | null;
  etat: Etat | null;
  observations: string | null;
  detail: string | null;
  /** Équipement essayé sur place : fonctionne, ne fonctionne pas, ou non testé (null). */
  fonctionne?: boolean | null;
  ordre: number;
  origine_id: string | null;
}
export interface Partie {
  id: string;
  edl_id: string;
  role: RolePartie;
  represente_id: string | null;
  civilite: string | null;
  prenom: string;
  nom: string;
  email: string | null;
  telephone: string | null;
  adresse: string | null;
  nouvelle_adresse: string | null;
  /** Mandataire professionnel : mentions reprises sur le document. */
  siret?: string | null;
  carte_pro_numero?: string | null;
  carte_pro_cci?: string | null;
  /** Société : pas de prénom attendu. Absent : non précisé. */
  personne_morale?: boolean | null;
  doit_signer: boolean;
  ordre: number;
}

const uuid = () => crypto.randomUUID();

/** Les lignes « pièces » et « éléments » d'une trame, prêtes à insérer. */
export function lignesDepuisModele(edlId: string, modeleId: string) {
  const modele = MODELES_LOGEMENT.find((m) => m.id === modeleId) ?? MODELES_LOGEMENT[0];
  const pieces: Omit<Piece, 'observations' | 'origine_id'>[] = [];
  const elements: Pick<Element, 'id' | 'edl_id' | 'piece_id' | 'categorie' | 'libelle' | 'ordre'>[] = [];
  modele.pieces.forEach((p, i) => {
    const type = pieceType(p.type);
    const pieceId = uuid();
    pieces.push({ id: pieceId, edl_id: edlId, zone: type.zone, nom: p.label ?? type.label, type_piece: type.id, ordre: i });
    type.elements.forEach((el, j) =>
      elements.push({ id: uuid(), edl_id: edlId, piece_id: pieceId, categorie: el.id, libelle: el.label, ordre: j }),
    );
  });
  return { pieces, elements };
}

/** Les éléments par défaut d'une pièce ajoutée à la main. */
export function elementsDePiece(edlId: string, pieceId: string, typePiece: string) {
  return pieceType(typePiece).elements.map((el, j) => ({
    id: uuid(), edl_id: edlId, piece_id: pieceId, categorie: el.id, libelle: el.label, ordre: j,
  }));
}

export interface DemandeCreation {
  organisationId: string;
  type: TypeEdl;
  realisePar: { id: string; nom: string };
  /** Logement existant, ou nouveau logement à créer avec son modèle de pièces. */
  logementId?: string;
  nouveauLogement?: Omit<Logement, 'id'> & { modeleId: string; nb_pieces: number | null; a_exterieur: boolean };
  /** Modèle de pièces pour un logement déjà enregistré. */
  modeleId?: string;
  /** EDL d'entrée dont on repart (sortie ou relevé). */
  entreeId?: string;
  /**
   * Le compte qui crée l'état des lieux. Particulier ou SCI : il est le bailleur. Professionnel : il agit
   * pour le compte du propriétaire, il est donc le mandataire du bailleur, et le bailleur reste à saisir.
   */
  compte: { type: 'particulier' | 'sci' | 'pro'; nom: string; adresse: string | null; siret?: string | null; carteProNumero?: string | null; carteProCci?: string | null };
}

/** Les parties de départ d'un nouvel état des lieux, selon le type de compte (décret n° 2016-382, art. 2). */
export function partiesDeDepart(edlId: string, compte: DemandeCreation['compte'], ids: { bailleur: string; mandataire: string }) {
  if (compte.type !== 'pro')
    return [{ id: ids.bailleur, edl_id: edlId, role: 'bailleur' as const, prenom: '', nom: compte.nom, adresse: compte.adresse, personne_morale: compte.type === 'sci' ? true : null, doit_signer: true, ordre: 0 }];
  return [
    // Le propriétaire : à saisir. Représenté, il ne signe pas : son mandataire signe pour lui.
    { id: ids.bailleur, edl_id: edlId, role: 'bailleur' as const, prenom: '', nom: '', adresse: null, personne_morale: false, doit_signer: false, ordre: 0 },
    { id: ids.mandataire, edl_id: edlId, role: 'mandataire_bailleur' as const, represente_id: ids.bailleur, prenom: '', nom: compte.nom, adresse: compte.adresse, personne_morale: true,
      siret: compte.siret?.replace(/\s/g, '') || null, carte_pro_numero: compte.carteProNumero?.trim() || null, carte_pro_cci: compte.carteProCci?.trim() || null, doit_signer: true, ordre: 1 },
  ];
}

export interface EdlLigne {
  id: string;
  organisation_id: string;
  logement_id: string;
  type: TypeEdl;
  statut: StatutEdl;
  date_edl: string;
  entree_id: string | null;
  date_edl_entree: string | null;
  bail_type: string;
  bail_date_entree: string | null;
  depot_garantie_cents: number | null;
  credit_consomme: boolean;
  pdf_path?: string | null;
  pdf_sha256?: string | null;
  pdf_signe_path?: string | null;
  pdf_signe_sha256?: string | null;
  genere_le?: string | null;
  remarques_generales: string | null;
  source?: string;
  signabail_bail_id?: string | null;
  updated_at?: string;
  _cree?: string;
}

/** Met à jour la copie locale si le réseau le permet, puis la lit. null : inconnu de l'appareil. */
/**
 * Garantit qu'une copie de l'état des lieux est sur l'appareil.
 * Si elle y est déjà, on n'attend PAS le réseau : l'écran s'affiche tout de suite avec la copie locale,
 * la mise à jour suit en arrière-plan et `siChange` n'est appelé que si le serveur apporte du neuf.
 * (Avant, chaque écran attendait l'envoi des photos en file puis une relecture complète : 6 à 10 s.)
 */
export async function assurerLocal(id: string, siChange?: () => void): Promise<void> {
  const present = !!(await local.lire('edl', id)) && (await local.lister('edl_pieces', 'edl_id', id)).length > 0;
  if (!present) { await local.tirerEdl(id); return; }
  if (local.estFrais(id)) return;
  void local.tirerEdl(id).then((r) => { if (r === 'a_jour' || r === 'absent') siChange?.(); }).catch(() => undefined);
}

export async function chargerEdl(id: string, siChange?: () => void): Promise<{ edl: EdlLigne; logement: Logement } | null> {
  await assurerLocal(id, siChange);
  const edl = await local.lire<EdlLigne>('edl', id);
  const logement = edl && (await local.lire<Logement>('logements', edl.logement_id));
  return edl && logement ? { edl, logement } : null;
}

/**
 * Un brouillon créé par le serveur à la signature d'un bail Signabail arrive avec
 * ses pièces mais sans leurs éléments : la trame vit dans l'application. On la
 * pose ici, une seule fois, à la première ouverture.
 */
export async function completerBrouillonRecu(edl: EdlLigne): Promise<boolean> {
  if (edl.source !== 'signabail' || edl.statut !== 'brouillon') return false;
  if ((await local.lister('edl_elements', 'edl_id', edl.id)).length) return false;
  let pieces = await local.lister<Piece>('edl_pieces', 'edl_id', edl.id);
  if (!pieces.length) {
    // Signabail ne connaît que le nombre de pièces : on part du modèle correspondant.
    const logement = await local.lire<Logement & { nb_pieces?: number | null }>('logements', edl.logement_id);
    const modele = logement?.type_bien === 'maison' ? 'maison' : logement?.type_bien === 'studio' ? 'studio' : `t${Math.min(Math.max(logement?.nb_pieces ?? 2, 1), 6)}`;
    const lignes = lignesDepuisModele(edl.id, modele);
    await local.inserer('edl_pieces', lignes.pieces.map((p) => ({ ...p, observations: null, origine_id: null })), 'Pièces');
    await local.inserer('edl_elements', lignes.elements.map((el) => ({ ...el, nature: null, etat: null, observations: null, detail: null, origine_id: null })), 'Éléments');
    return true;
  }
  pieces = pieces.filter(Boolean);
  for (const p of pieces) {
    const type = pieceType(p.type_piece ?? typeDepuisNom(p.nom));
    await local.modifier('edl_pieces', p.id, { type_piece: type.id, zone: type.zone }, p.nom);
    await local.inserer('edl_elements', elementsDePiece(edl.id, p.id, type.id).map((el) => ({ ...el, nature: null, etat: null, observations: null, detail: null, origine_id: null })), p.nom);
  }
  // Détecteur de fumée, tableau électrique, chaudière… : hors pièces, donc absents d'un bail.
  if (!pieces.some((p) => (p.type_piece ?? typeDepuisNom(p.nom)) === 'equipements')) {
    const id = uuid();
    const type = pieceType('equipements');
    await local.inserer('edl_pieces', { id, edl_id: edl.id, zone: type.zone, nom: type.label, type_piece: type.id, observations: null, origine_id: null, ordre: pieces.length }, type.label);
    await local.inserer('edl_elements', elementsDePiece(edl.id, id, type.id).map((el) => ({ ...el, nature: null, etat: null, observations: null, detail: null, origine_id: null })), type.label);
  }
  return true;
}

/**
 * Crée l'EDL et tout son contenu de départ dans la copie locale ; l'envoi au
 * serveur suit dès qu'il y a du réseau. Fonctionne donc dans une cave.
 */
export async function creerEdl(d: DemandeCreation): Promise<string> {
  const edlId = uuid();
  let logementId = d.logementId;
  let modeleId = d.modeleId ?? 't2';

  if (d.nouveauLogement) {
    const { modeleId: m, ...logement } = d.nouveauLogement;
    modeleId = m;
    logementId = uuid();
    await local.inserer('logements', { id: logementId, organisation_id: d.organisationId, ...logement }, 'Logement');
  }
  if (!logementId) throw new Error('Logement manquant');

  let entree: EdlLigne | undefined;
  if (d.entreeId) {
    await local.tirerEdl(d.entreeId);
    entree = await local.lire<EdlLigne>('edl', d.entreeId);
    if (!entree) throw new Error('entree_indisponible');
  }
  const logement = await local.lire<Logement>('logements', logementId);

  await local.inserer(
    'edl',
    {
      id: edlId,
      organisation_id: d.organisationId,
      logement_id: logementId,
      type: d.type,
      entree_id: d.entreeId ?? null,
      date_edl_entree: entree ? entree.date_edl.slice(0, 10) : null,
      bail_type: entree?.bail_type ?? (logement?.meuble ? 'meuble' : 'vide'),
      bail_date_entree: entree?.bail_date_entree ?? null,
      depot_garantie_cents: entree?.depot_garantie_cents ?? null,
      realise_par: d.realisePar.id,
      realise_par_nom: d.realisePar.nom,
      date_edl: new Date().toISOString(),
    },
    'Nouvel état des lieux',
    // Remplis par le serveur ; présents localement pour l'affichage immédiat.
    { statut: 'brouillon', credit_consomme: false, remarques_generales: null },
  );

  if (d.entreeId) {
    await copierDepuisEntree(edlId, d.entreeId);
  } else {
    const { pieces, elements } = lignesDepuisModele(edlId, modeleId);
    await local.inserer('edl_pieces', pieces, 'Pièces');
    await local.inserer('edl_elements', elements, 'Éléments');
    // Le bailleur d'abord : la clé étrangère du mandataire l'exige.
    for (const partie of partiesDeDepart(edlId, d.compte, { bailleur: uuid(), mandataire: uuid() })) await local.inserer('edl_parties', partie, partie.role === 'bailleur' ? 'Bailleur' : 'Mandataire du bailleur');
  }
  return edlId;
}

/** Une clé de la sortie, reprise de l'entrée : le nombre remis à l'entrée est gardé, le nombre restitué part du même chiffre et se corrige sur place. */
export function clesDepuisEntree(edlId: string, cles: { id: string; nature: string; nombre: number; destination: string; ordre: number }[], id: () => string = uuid) {
  return [...cles].sort((a, b) => a.ordre - b.ordre).map((c) => ({ id: id(), edl_id: edlId, nature: c.nature, nombre: c.nombre, nombre_entree: c.nombre, destination: c.destination, ordre: c.ordre, origine_id: c.id }));
}
/** Le mobilier de la sortie, repris de l'entrée : mêmes meubles, mêmes quantités ; l'état reste à constater. */
export function inventaireDepuisEntree(edlId: string, lignes: { id: string; code_decret: string | null; libelle: string; quantite: number; ordre: number }[], id: () => string = uuid) {
  return [...lignes].sort((a, b) => a.ordre - b.ordre).map((l) => ({ id: id(), edl_id: edlId, code_decret: l.code_decret, libelle: l.libelle, quantite: l.quantite, etat: null, observations: null, ordre: l.ordre, origine_id: l.id }));
}

/** Sortie ou relevé : mêmes pièces, mêmes éléments, mêmes parties, mêmes clés, même mobilier ; les états restent à constater. */
async function copierDepuisEntree(edlId: string, entreeId: string) {
  const [pieces, elements, parties, cles, inventaire] = await Promise.all([
    local.lister<Piece>('edl_pieces', 'edl_id', entreeId),
    local.lister<Element>('edl_elements', 'edl_id', entreeId),
    local.lister<Partie>('edl_parties', 'edl_id', entreeId),
    local.lister<{ id: string; nature: string; nombre: number; destination: string; ordre: number }>('edl_cles', 'edl_id', entreeId),
    local.lister<{ id: string; code_decret: string | null; libelle: string; quantite: number; ordre: number }>('edl_inventaire', 'edl_id', entreeId),
  ]);
  const nouvellePiece = new Map<string, string>();
  const lignesPieces = pieces.map((p) => {
    const id = uuid();
    nouvellePiece.set(p.id, id);
    return { id, edl_id: edlId, zone: p.zone, nom: p.nom, type_piece: p.type_piece, ordre: p.ordre, origine_id: p.id };
  });
  const lignesElements = elements.map((el) => ({
    id: uuid(), edl_id: edlId, piece_id: nouvellePiece.get(el.piece_id)!, categorie: el.categorie,
    libelle: el.libelle, nature: el.nature, ordre: el.ordre, origine_id: el.id,
  }));
  const nouvellePartie = new Map<string, string>();
  parties.forEach((p) => nouvellePartie.set(p.id, uuid()));
  const lignesParties = [...parties]
    // Les représentés avant leurs mandataires : la clé étrangère l'exige.
    .sort((a, b) => Number(!!a.represente_id) - Number(!!b.represente_id))
    .map((p) => ({
      id: nouvellePartie.get(p.id)!, edl_id: edlId, role: p.role,
      represente_id: p.represente_id ? nouvellePartie.get(p.represente_id)! : null,
      civilite: p.civilite, prenom: p.prenom, nom: p.nom, email: p.email, telephone: p.telephone,
      adresse: p.adresse, siret: p.siret ?? null, carte_pro_numero: p.carte_pro_numero ?? null, carte_pro_cci: p.carte_pro_cci ?? null, personne_morale: p.personne_morale ?? null,
      doit_signer: p.doit_signer, ordre: p.ordre,
    }));
  if (lignesPieces.length) await local.inserer('edl_pieces', lignesPieces, 'Pièces');
  if (lignesElements.length) await local.inserer('edl_elements', lignesElements, 'Éléments');
  if (lignesParties.length) await local.inserer('edl_parties', lignesParties, 'Parties');
  if (cles.length) await local.inserer('edl_cles', clesDepuisEntree(edlId, cles), 'Clés');
  if (inventaire.length) await local.inserer('edl_inventaire', inventaireDepuisEntree(edlId, inventaire), 'Inventaire');
}

/**
 * Sortie : joint à chaque élément l'état constaté à l'entrée (lu sur l'appareil). Sans entrée de référence,
 * ou si elle n'est pas encore arrivée sur l'appareil, les éléments sont rendus tels quels.
 */
export async function avecEtatEntree<T extends Pick<Element, 'origine_id'>>(elements: T[], entreeId: string | null | undefined): Promise<(T & { etat_entree?: Etat | null })[]> {
  if (!entreeId) return elements;
  const etats = new Map((await local.lister<Pick<Element, 'id' | 'etat'>>('edl_elements', 'edl_id', entreeId)).map((e) => [e.id, e.etat]));
  return elements.map((e) => (e.origine_id && etats.has(e.origine_id) ? { ...e, etat_entree: etats.get(e.origine_id) } : e));
}

export interface Avancement {
  total: number;
  faits: number;
  aSignaler: number;
}
export function avancement(elements: (Pick<Element, 'etat'> & { etat_entree?: Etat | null })[]): Avancement {
  return {
    total: elements.length,
    faits: elements.filter((x) => x.etat !== null).length,
    // Sortie : seules comptent les dégradations depuis l'entrée (voir `estASignaler`).
    aSignaler: elements.filter(estASignaler).length,
  };
}

// ── Contrôles ───────────────────────────────────────────────────────────────
import { controler, estASignaler, type Alerte, type DonneesControle } from './controles';

/** Lit dans la copie locale tout ce que les contrôles examinent, et rend le verdict. */
export async function controlerEdl(edlId: string): Promise<{ alertes: Alerte[]; donnees: DonneesControle } | null> {
  const edl = await local.lire<EdlLigne>('edl', edlId);
  const logement = edl && (await local.lire<Logement>('logements', edl.logement_id));
  if (!edl || !logement) return null;
  const lister = <T,>(t: Parameters<typeof local.lister>[0]) => local.lister<T>(t, 'edl_id', edlId);
  const donnees: DonneesControle = {
    type: edl.type,
    meuble: estMeuble(logement.meuble, edl.bail_type),
    sansCompteurs: logement.type_bien === 'garage',
    entreeConnue: !!edl.entree_id || !!edl.date_edl_entree,
    dateEdl: edl.date_edl, dateEntree: edl.date_edl_entree,
    parties: await lister('edl_parties'),
    pieces: await lister('edl_pieces'),
    elements: await avecEtatEntree(await lister<Element>('edl_elements'), edl.entree_id),
    compteurs: await lister('edl_compteurs'),
    cles: await lister('edl_cles'),
    inventaire: await lister('edl_inventaire'),
    photos: await lister('edl_photos'),
  };
  return { alertes: controler(donnees), donnees };
}

export const estMeuble = (logementMeuble: boolean, bailType: string) =>
  logementMeuble || ['meuble', 'mobilite', 'etudiant'].includes(bailType);

/** « 18 432,5 » ou « 18432.5 » → nombre ; vide → null ; illisible → NaN. */
export function lireIndex(saisie: string): number | null {
  const v = saisie.replace(/[\s  ]/g, '').replace(',', '.');
  if (!v) return null;
  return /^\d+(\.\d{1,3})?$/.test(v) ? Number(v) : NaN;
}

// ── Repartir d'une entrée ────────────────────────────────────────────────────
/** Seule une entrée signée fait référence : un brouillon peut encore changer, il ne prouve rien. Les plus récentes d'abord. */
export function entreesReprenables<T extends Pick<EdlLigne, 'type' | 'statut' | 'date_edl'>>(edl: T[]): T[] {
  return edl.filter((x) => x.type === 'entrant' && x.statut === 'signe').sort((a, b) => b.date_edl.localeCompare(a.date_edl));
}
/** « T2 Balances — 12/11/2026 — Hugo Marty » : de quoi distinguer deux entrées du même logement. */
export function libelleEntree(x: { date_edl: string; logements: { libelle: string } | null; locataires: string }): string {
  return [x.logements?.libelle ?? 'Logement', new Date(x.date_edl).toLocaleDateString('fr-FR'), x.locataires || 'locataire non renseigné'].join(' — ');
}
/** Les locataires d'un état des lieux, lus sur l'appareil ; à défaut (jamais ouvert ici), sur le serveur. */
/** « Hugo Marty, Léa Marty » : les locataires nommés d'une liste de parties, dans leur ordre. Vide s'il n'y en a pas. */
export function nommerLocataires(parties: Pick<Partie, 'role' | 'prenom' | 'nom' | 'ordre'>[]): string {
  return parties.filter((p) => p.role === 'locataire').sort((a, b) => (a.ordre ?? 0) - (b.ordre ?? 0))
    .map((p) => [p.prenom, p.nom].map((x) => x?.trim()).filter(Boolean).join(' ')).filter(Boolean).join(', ');
}
export async function nomsLocataires(edlId: string): Promise<string> {
  const nommer = (l: Pick<Partie, 'prenom' | 'nom'>[]) => l.map((p) => [p.prenom, p.nom].filter(Boolean).join(' ')).filter(Boolean).join(', ');
  let parties = (await local.lister<Partie>('edl_parties', 'edl_id', edlId)).filter((p) => p.role === 'locataire');
  if (!parties.length) {
    try {
      const { supabase } = await import('./supabase');
      const { data } = await supabase.from('edl_parties').select('prenom, nom, role, ordre').eq('edl_id', edlId).eq('role', 'locataire').order('ordre');
      parties = (data ?? []) as Partie[];
    } catch { /* hors connexion : le logement et la date suffisent */ }
  }
  return nommer(parties);
}
