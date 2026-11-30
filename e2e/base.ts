import { execFileSync } from 'node:child_process';

const BASE = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
export const sql = (requete: string) => execFileSync('psql', [BASE, '-At', '-v', 'ON_ERROR_STOP=1', '-c', requete], { encoding: 'utf8' }).trim();

/**
 * Marque « signés » les états des lieux d'entrée d'un compte de test, sans passer par tout le parcours de signature
 * (déjà couvert par signature.spec.ts) : seule une entrée signée peut servir de référence à une sortie.
 */
export function signerLesEntrees(email: string) {
  sql(`set session_replication_role = replica;
       update public.edl set statut = 'signe', signe_le = now() where type = 'entrant'
         and organisation_id in (select m.organisation_id from public.organisation_membres m join auth.users u on u.id = m.user_id where u.email = '${email}');`);
}
