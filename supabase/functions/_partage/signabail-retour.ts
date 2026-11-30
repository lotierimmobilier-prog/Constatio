// Constatio → Signabail : l'état des lieux signé repart vers le bail dont il est né (message « edl.signe »).
//   POST <adresse de réception>   en-tête X-Partenaire-Signature (même format et même secret que dans l'autre sens)
// Le message ne transporte pas le PDF : il donne une adresse de téléchargement temporaire et l'empreinte du
// document. Signabail télécharge, vérifie l'empreinte, range le fichier sous le bail.
// Réponses attendues (les mêmes que pour Quittancio, lues par « interpreterReponse ») :
//   200 recu | deja | refuse | ignore (message d'essai) | inconnu (bail ou compte introuvable : on réessaie quatorze jours)
//   400 forme invalide, 401 signature, 503 liaison non réglée.
// Fichier pur : il tourne dans la fonction serveur (Deno) et dans les tests (Node).
// Minimisation : ni nom, ni adresse, ni e-mail. Le bail, lui, est déjà chez Signabail.
import { signer } from './signature.ts';

/** L'adresse de téléchargement vaut sept jours : de quoi couvrir les nouvelles tentatives. */
export const DUREE_LIEN_SECONDES = 7 * 86_400;
const DELAI_RESEAU_MS = 30_000;

export const idMessageSignabail = (edlId: string) => `constatio-edl-signe-${edlId}`;

/** https seulement (ou boucle locale pour un banc d'essai), sans paramètre ni espace. null sinon. */
export function adresseReception(brute: unknown): string | null {
  if (typeof brute !== 'string') return null;
  const v = brute.trim().replace(/\/+$/, '');
  return /^https:\/\/[A-Za-z0-9.-]+(:[0-9]{2,5})?(\/[A-Za-z0-9/_-]*)?$/.test(v) || /^http:\/\/(localhost|127\.0\.0\.1)(:[0-9]{2,5})?(\/[A-Za-z0-9/_-]*)?$/.test(v) ? v : null;
}

export interface EdlSigne {
  edlId: string;
  type: 'entrant' | 'sortant' | 'releve';
  dateEdl: string;             // ISO
  signeLe: string;             // ISO
  compteId: string;            // le compte Signabail relié
  bailId: string;              // le bail Signabail
  document: { url: string; sha256: string; octets: number };
}
const TYPES: Record<EdlSigne['type'], string> = { entrant: 'entree', sortant: 'sortie', releve: 'releve' };
const texte = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export type MessageSignabail = { ok: true; id: string; corps: string } | { ok: false; detail: string };

/** Le corps JSON du message. Refuse ce qui ne pourrait pas être rangé : pas de bail, pas d'empreinte, adresse non sûre. */
export function construireMessageSignabail(e: EdlSigne, o: { maintenant?: number; test?: boolean } = {}): MessageSignabail {
  const compte = texte(e.compteId, 200), bail = texte(e.bailId, 200);
  if (!compte || !bail) return { ok: false, detail: 'compte ou bail Signabail manquant' };
  if (!/^[0-9a-f]{64}$/.test(e.document.sha256)) return { ok: false, detail: 'empreinte du document absente' };
  if (!/^https:\/\//.test(e.document.url) && !/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(e.document.url)) return { ok: false, detail: 'adresse du document non sûre' };
  const jour = /^\d{4}-\d{2}-\d{2}/.exec(e.dateEdl)?.[0] ?? 'sans-date';
  const id = idMessageSignabail(e.edlId);
  return { ok: true, id, corps: JSON.stringify({
    id, source: 'constatio', type: 'edl.signe', test: o.test === true, cree_le: new Date(o.maintenant ?? Date.now()).toISOString(),
    compte: { id: compte },
    bail: { id: bail },
    edl: { id: e.edlId, type: TYPES[e.type], date: e.dateEdl, signe_le: e.signeLe },
    // La taille est indicative (elle peut ne pas être connue) : c'est l'empreinte qui fait foi.
    document: { nom: `Etat des lieux ${TYPES[e.type]} ${jour}.pdf`, sha256: e.document.sha256, ...(e.document.octets > 0 ? { octets: e.document.octets } : {}), url: e.document.url },
  }) };
}

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ status: number; json(): Promise<unknown> }>;

/** Poste le message signé. Ne lève jamais : une panne réseau devient un statut 0. */
export async function envoyerASignabail(adresse: string, secret: string, corps: string, o: { fetch?: Fetch; maintenant?: number } = {}): Promise<{ http: number; corps: unknown }> {
  const requete = o.fetch ?? (fetch as unknown as Fetch);
  try {
    const reponse = await requete(adresse, {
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
