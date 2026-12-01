// Liaison avec Quittancio (gestion locative) : messages signés, réponses, délais.
//
// Même signature que pour Signabail (_partage/signature.ts) :
//   X-Partenaire-Signature: t=<secondes>,v1=<HMAC-SHA256 hexadécimal de « t.corps »>
// Deux messages, chacun envoyé à une adresse de base réglée par le super administrateur :
//   POST {base}/relier      « liaison.demande » : le titulaire saisit le code à usage unique donné par Quittancio ;
//   POST {base}/documents   « edl.termine »     : l'état des lieux signé, une fois, vers la bonne location.
// Ce fichier est pur (aucun accès à la base ni au réseau, hors fetch passé en paramètre) : il tourne dans
// les fonctions serveur (Deno), dans l'interface et dans les tests (Node).
//
// Minimisation : le message ne porte que ce que le contrat de Quittancio liste (adresse du bien, noms de
// famille des locataires, PDF). Ni e-mail ni téléphone de locataire, ni dépôt de garantie, ni photo à part.
import { signer } from './signature.ts';

/** Le PDF doit tenir en 2 Mo (limite de Quittancio, comme son dépôt à la main). C'est la valeur par défaut :
 *  la limite en vigueur se règle dans l'administration (paramètre « quittancio_pdf_max_octets »). */
export const PDF_MAX_OCTETS = 2 * 1024 * 1024;
/** La limite réglée, ramenée entre 1 et 20 Mo ; la valeur par défaut si elle est absente ou illisible. */
export function limitePdf(reglee: unknown): number {
  const n = typeof reglee === 'number' ? reglee : typeof reglee === 'string' && /^\d+$/.test(reglee) ? Number(reglee) : NaN;
  return Number.isFinite(n) ? Math.min(Math.max(Math.round(n), 1024 * 1024), 20 * 1024 * 1024) : PDF_MAX_OCTETS;
}
/** « 2,4 Mo » : pour les notes du journal et l'écran d'administration. */
export const enMo = (octets: number) => `${(octets / (1024 * 1024)).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} Mo`;
/** Un état des lieux resté inconnu de Quittancio est réessayé pendant quatorze jours, puis abandonné. */
export const DELAI_INCONNU_JOURS = 14;
/** Échecs techniques (réseau, 401, 429, 5xx) tolérés avant d'abandonner : un toutes les quinze minutes, soit trois heures. */
export const ECHECS_MAX = 12;
export const PAUSE_ECHEC_MINUTES = 15;
const DELAI_RESEAU_MS = 30_000;

// ── Code de liaison ──────────────────────────────────────────────────────────────────────────
/** « k3m9z bxd4t » → « K3M9Z-BXD4T » ; null si ce n'est pas un code de dix caractères. */
export function normaliserCode(saisie: unknown): string | null {
  if (typeof saisie !== 'string') return null;
  const brut = saisie.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return brut.length === 10 ? `${brut.slice(0, 5)}-${brut.slice(5)}` : null;
}

// ── Adresse de base ──────────────────────────────────────────────────────────────────────────
/** « https://quittancio.fr/api/liaison/ » → « https://quittancio.fr/api/liaison » ; null si l'adresse n'est pas sûre (https seulement, sauf boucle locale). */
export function adresseBase(brute: unknown): string | null {
  if (typeof brute !== 'string') return null;
  const v = brute.trim().replace(/\/+$/, '');
  return /^https:\/\/[A-Za-z0-9.-]+(:[0-9]{2,5})?(\/[A-Za-z0-9/_-]*)?$/.test(v) || /^http:\/\/(localhost|127\.0\.0\.1)(:[0-9]{2,5})?(\/[A-Za-z0-9/_-]*)?$/.test(v) ? v : null;
}

// ── Utilitaires ──────────────────────────────────────────────────────────────────────────────
const hex = (o: ArrayBuffer) => [...new Uint8Array(o)].map((x) => x.toString(16).padStart(2, '0')).join('');
export async function empreinteSha256(octets: Uint8Array): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', new Uint8Array(octets)));
}
/** Base64 sans dépiler tout le tableau d'un coup (un PDF de 2 Mo ferait déborder la pile). */
export function enBase64(octets: Uint8Array): string {
  let s = '';
  for (let i = 0; i < octets.length; i += 0x8000) s += String.fromCharCode(...octets.subarray(i, i + 0x8000));
  return btoa(s);
}
const texte = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Identifiant du message d'un état des lieux : le même pour un même état des lieux, donc un rejeu ne crée jamais de doublon chez Quittancio. */
export const idMessageEdl = (edlId: string) => `constatio-edl-termine-${edlId}`;

// ── Demande de liaison ───────────────────────────────────────────────────────────────────────
export interface CompteLiaison { id: string; email: string }

/** Le corps JSON de la demande de liaison. null si le code n'a pas la forme attendue. */
export function construireDemandeLiaison(o: { code: string; compte: CompteLiaison; maintenant?: number; uuid?: string }): { id: string; corps: string } | null {
  const code = normaliserCode(o.code);
  const email = texte(o.compte.email, 254).toLowerCase();
  const compte = texte(o.compte.id, 200);
  if (!code || !compte || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return null;
  const id = `liaison-${o.uuid ?? crypto.randomUUID()}`;
  return { id, corps: JSON.stringify({ id, source: 'constatio', type: 'liaison.demande', cree_le: new Date(o.maintenant ?? Date.now()).toISOString(), code, compte: { id: compte, email } }) };
}

export type IssueLiaison =
  | { issue: 'ok'; nomCompte: string }
  | { issue: 'refuse' | 'conflit' | 'trop_d_essais' | 'signature' | 'non_regle' | 'indisponible' | 'format' };

/** Ce que répond Quittancio à une demande de liaison. */
export function lireReponseLiaison(http: number, corps: unknown): IssueLiaison {
  const c = (corps ?? {}) as Record<string, unknown>;
  if (http === 401) return { issue: 'signature' };
  if (http === 429) return { issue: 'trop_d_essais' };
  if (http === 503) return { issue: 'non_regle' };
  if (http === 400) return { issue: 'format' };
  if (http !== 200) return { issue: 'indisponible' };
  if (c.statut === 'ok') return { issue: 'ok', nomCompte: texte(c.compte, 200) || 'votre compte Quittancio' };
  if (c.statut === 'conflit') return { issue: 'conflit' };
  if (c.statut === 'refuse') return { issue: 'refuse' };
  return { issue: 'indisponible' };
}

/** La phrase montrée au titulaire. */
export const MESSAGES_LIAISON: Record<Exclude<IssueLiaison['issue'], 'ok'>, string> = {
  refuse: 'Code inconnu, expiré ou déjà utilisé. Demandez-en un nouveau dans Quittancio.',
  conflit: 'Ce compte Constatio est déjà relié à un autre compte Quittancio. Déliez-le d’abord dans Quittancio.',
  trop_d_essais: 'Trop d’essais. Patientez une dizaine de minutes, puis réessayez avec un code valide.',
  signature: 'Quittancio n’a pas reconnu la signature de Constatio : les deux secrets de liaison ne sont pas identiques. Prévenez l’administrateur.',
  non_regle: 'La liaison n’est pas encore activée chez Quittancio. Réessayez plus tard.',
  indisponible: 'Quittancio ne répond pas comme prévu. Réessayez dans quelques minutes.',
  format: 'Quittancio a refusé la demande (format). Prévenez l’administrateur.',
};

// ── Message « état des lieux terminé » ───────────────────────────────────────────────────────
export interface EdlAEnvoyer {
  edlId: string;
  type: 'entrant' | 'sortant' | 'releve';
  dateEdl: string;                                   // ISO
  compte: CompteLiaison;
  logement: { adresse: string; code_postal: string; ville: string };
  locataires: { prenom?: string | null; nom: string }[];
}

const TYPES: Record<EdlAEnvoyer['type'], string> = { entrant: 'entree', sortant: 'sortie', releve: 'releve' };

/** « Etat des lieux entree 2026-11-30.pdf » : ni adresse ni nom dans le nom du fichier. */
export function nomDocument(type: EdlAEnvoyer['type'], dateEdl: string): string {
  const jour = /^\d{4}-\d{2}-\d{2}/.exec(dateEdl)?.[0] ?? 'sans-date';
  return `Etat des lieux ${TYPES[type]} ${jour}.pdf`;
}

/** Les noms de famille des locataires (jamais les mandataires), sans doublon, dix au plus : Quittancio rapproche par nom. */
export function nomsLocataires(parties: { prenom?: string | null; nom: string }[]): { nom: string }[] {
  const vus = new Set<string>();
  const sortie: { nom: string }[] = [];
  for (const p of parties) {
    const nom = texte(p.nom, 120);
    const cle = nom.toLowerCase();
    if (!nom || vus.has(cle)) continue;
    vus.add(cle);
    sortie.push({ nom });
    if (sortie.length === 10) break;
  }
  return sortie;
}

export type MessageEdl = { ok: true; id: string; corps: string; sha256: string; octets: number; test: boolean } | { ok: false; motif: 'pdf_vide' | 'pdf_illisible' | 'pdf_trop_lourd'; detail: string; octets: number };

/** Construit le corps JSON du message. Refuse un PDF vide, qui n'en est pas un, ou plus lourd que la limite (le motif et la taille sont journalisés par l'appelant).
 *  `test` : message d'essai (mode test, compte de recette). Il part quand même : Quittancio contrôle la signature et la forme, puis répond « ignore ». */
export async function construireMessageEdl(e: EdlAEnvoyer, pdf: Uint8Array, o: { maintenant?: number; test?: boolean; maxOctets?: number } = {}): Promise<MessageEdl> {
  const max = o.maxOctets ?? PDF_MAX_OCTETS, test = o.test === true, maintenant = o.maintenant ?? Date.now();
  if (pdf.length === 0) return { ok: false, motif: 'pdf_vide', detail: 'le PDF signé est vide', octets: 0 };
  if (pdf.length > max) return { ok: false, motif: 'pdf_trop_lourd', detail: `le PDF signé pèse ${enMo(pdf.length)} (${pdf.length} octets), la limite est de ${enMo(max)}`, octets: pdf.length };
  if (String.fromCharCode(...pdf.subarray(0, 5)) !== '%PDF-') return { ok: false, motif: 'pdf_illisible', detail: 'le fichier ne commence pas par %PDF-', octets: pdf.length };
  const id = idMessageEdl(e.edlId);
  const sha256 = await empreinteSha256(pdf);
  const corps = JSON.stringify({
    id, source: 'constatio', type: 'edl.termine', test, cree_le: new Date(maintenant).toISOString(),
    compte: { id: texte(e.compte.id, 200), email: texte(e.compte.email, 254).toLowerCase() },
    logement: { adresse: texte(e.logement.adresse, 200), code_postal: texte(e.logement.code_postal, 10), ville: texte(e.logement.ville, 100) },
    locataires: nomsLocataires(e.locataires),
    document: { nom: nomDocument(e.type, e.dateEdl), sha256, pdf_base64: enBase64(pdf) },
  });
  return { ok: true, id, corps, sha256, octets: pdf.length, test };
}

// ── Réponse à un envoi : que faire du message ? ──────────────────────────────────────────────
export type Issue =
  | { sort: 'definitif'; resultat: 'recu' | 'deja' | 'refuse' | 'ignore' }      // Quittancio a répondu : on n'insiste pas
  | { sort: 'inconnu' }                                                        // compte pas (ou plus) relié : on réessaie quatorze jours
  | { sort: 'abandon'; motif: string; code: 'format' | 'refus_taille' }       // 400/413 : le renvoyer à l'identique ne changerait rien
  | { sort: 'echec'; motif: string };                                          // 401/429/5xx/réseau : on réessaie, un nombre limité de fois

export function interpreterReponse(http: number, corps: unknown): Issue {
  const statut = ((corps ?? {}) as Record<string, unknown>).statut;
  if (http === 200) {
    if (statut === 'recu' || statut === 'deja' || statut === 'refuse' || statut === 'ignore') return { sort: 'definitif', resultat: statut };
    if (statut === 'inconnu') return { sort: 'inconnu' };
    return { sort: 'echec', motif: 'réponse 200 sans statut reconnu' };
  }
  if (http === 400) return { sort: 'abandon', motif: 'message refusé par Quittancio (400, format)', code: 'format' };
  if (http === 413) return { sort: 'abandon', motif: 'message refusé par Quittancio (413, trop lourd)', code: 'refus_taille' };
  if (http === 401) return { sort: 'echec', motif: 'signature refusée par Quittancio (401) : secrets différents ?' };
  if (http === 503) return { sort: 'echec', motif: 'liaison non réglée chez Quittancio (503)' };
  if (http === 0) return { sort: 'echec', motif: 'Quittancio injoignable (réseau)' };
  return { sort: 'echec', motif: `réponse inattendue de Quittancio (${http})` };
}

/** Pourquoi une ligne attend encore ou s'est arrêtée : sert au suivi de l'administration (comptage, renvoi). */
export type Motif = 'inconnu' | 'echec' | 'format' | 'refus_taille' | 'pdf_trop_lourd' | 'pdf_vide' | 'pdf_illisible' | 'empreinte' | 'sans_document' | 'liaison_retiree';
export type Decision =
  | { statut: 'attente'; prochain: Date; echecs: number; note: string | null; motif: Motif }
  | { statut: 'envoye'; resultat: string; note: string | null }
  | { statut: 'abandonne'; note: string; motif: Motif };

/** Après une réponse : le nouvel état de la ligne de la file. */
export function decider(issue: Issue, o: { creeLe: Date; echecs: number; maintenant?: Date }): Decision {
  const now = o.maintenant ?? new Date();
  const dans = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
  switch (issue.sort) {
    case 'definitif': return { statut: 'envoye', resultat: issue.resultat, note: issue.resultat === 'refuse' ? 'Quittancio a refusé le document (visible chez le bailleur)' : issue.resultat === 'ignore' ? 'message d’essai : Quittancio l’a contrôlé sans le ranger' : null };
    case 'abandon': return { statut: 'abandonne', note: issue.motif, motif: issue.code };
    case 'inconnu': {
      const limite = o.creeLe.getTime() + DELAI_INCONNU_JOURS * 86_400_000;
      return now.getTime() >= limite
        ? { statut: 'abandonne', note: `compte inconnu de Quittancio pendant ${DELAI_INCONNU_JOURS} jours : abandon`, motif: 'inconnu' }
        : { statut: 'attente', prochain: dans(PAUSE_ECHEC_MINUTES), echecs: o.echecs, note: 'compte pas encore relié chez Quittancio : nouvel essai', motif: 'inconnu' };
    }
    case 'echec': {
      const echecs = o.echecs + 1;
      return echecs >= ECHECS_MAX
        ? { statut: 'abandonne', note: `${issue.motif} — abandon après ${echecs} essais`, motif: 'echec' }
        : { statut: 'attente', prochain: dans(PAUSE_ECHEC_MINUTES), echecs, note: issue.motif, motif: 'echec' };
    }
  }
}

// ── Envoi signé ──────────────────────────────────────────────────────────────────────────────
type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ status: number; json(): Promise<unknown> }>;

/** Poste un message signé. Ne lève jamais : une panne réseau devient un statut 0. */
export async function poster(base: string, chemin: 'relier' | 'documents', secret: string, corps: string, o: { fetch?: Fetch; maintenant?: number } = {}): Promise<{ http: number; corps: unknown }> {
  const requete = o.fetch ?? (fetch as unknown as Fetch);
  try {
    const reponse = await requete(`${base}/${chemin}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Partenaire-Signature': await signer(secret, corps, o.maintenant) },
      body: corps,
      signal: AbortSignal.timeout(DELAI_RESEAU_MS),
    });
    let json: unknown = null;
    try { json = await reponse.json(); } catch { /* corps vide ou illisible */ }
    return { http: reponse.status, corps: json };
  } catch {
    return { http: 0, corps: null };
  }
}

// ── Titulaire de plusieurs comptes : lequel relier ? ─────────────────────────────────────────
export type ChoixCompte = { ok: true; organisation: string } | { ok: false; motif: 'titulaire' | 'choisir' | 'pas_titulaire' };
/** Le compte à relier parmi ceux dont l'appelant est titulaire : celui qu'il désigne, ou le seul qu'il a. */
export function choisirCompte(titulaireDe: string[], demande: unknown): ChoixCompte {
  if (!titulaireDe.length) return { ok: false, motif: 'titulaire' };
  if (typeof demande === 'string' && demande) return titulaireDe.includes(demande) ? { ok: true, organisation: demande } : { ok: false, motif: 'pas_titulaire' };
  return titulaireDe.length === 1 ? { ok: true, organisation: titulaireDe[0] } : { ok: false, motif: 'choisir' };
}
