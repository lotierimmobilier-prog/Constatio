// Liaison avec Quittancio, vue de l'application. Tout se décide côté serveur
// (fonction « quittancio-relier », fonctions de la base) : ici, on demande et on traduit la réponse.
import { supabase } from './supabase';
export { normaliserCode } from '../../supabase/functions/_partage/quittancio';

export interface Liaison { nom_compte: string; relie_le: string }
export type ResultatLiaison = { ton: 'succes' | 'erreur'; texte: string; compte?: string };

const GENERIQUE = 'Une erreur est survenue. Réessayez dans un instant.';

/** Le compte est-il relié ? Les membres lisent le nom du compte Quittancio, rien de plus. */
export async function lireLiaison(organisationId: string): Promise<Liaison | null> {
  const { data, error } = await supabase.from('liaison_quittancio').select('nom_compte, relie_le').eq('organisation_id', organisationId).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as Liaison | null) ?? null;
}

/** Envoie le code saisi par le titulaire. */
export async function relier(code: string): Promise<ResultatLiaison> {
  const { data, error } = await supabase.functions.invoke('quittancio-relier', { body: { code } });
  if (error) {
    const contexte = (error as { context?: Response }).context;
    if (contexte?.status === 401) return { ton: 'erreur', texte: 'Votre session a expiré : reconnectez-vous.' };
    return { ton: 'erreur', texte: /fetch|network/i.test(error.message) ? 'Connexion impossible. Vérifiez votre réseau puis réessayez.' : GENERIQUE };
  }
  const r = (data ?? {}) as { statut?: string; compte?: string; message?: string };
  if (r.statut === 'ok') return { ton: 'succes', texte: `Relié à ${r.compte ?? 'Quittancio'}`, compte: r.compte };
  return { ton: 'erreur', texte: r.message ?? GENERIQUE };
}

/** Oublie la liaison ici et arrête les envois. Quittancio garde ce qu'il a déjà reçu. */
export async function delier(): Promise<ResultatLiaison> {
  const { error } = await supabase.rpc('quittancio_delier');
  if (error) return { ton: 'erreur', texte: error.code === '42501' || error.code === 'P0001' ? error.message : GENERIQUE };
  return { ton: 'succes', texte: 'Compte délié : plus aucun état des lieux n’est envoyé à Quittancio.' };
}
