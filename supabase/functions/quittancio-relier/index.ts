// Relier le compte Constatio à Quittancio (gestion locative), avec le code à usage unique donné par Quittancio.
//   { code: 'K3M9Z-BXD4T' }   avec la session du titulaire du compte (JWT vérifié par Supabase)
// Réponses (toujours 200 pour un résultat de métier ; le navigateur affiche « message ») :
//   { statut: 'ok', compte }      relié : « Relié à <nom du compte Quittancio> » ;
//   { statut: 'refuse' }          code inconnu, expiré ou déjà utilisé ;
//   { statut: 'erreur', motif }   conflit, trop d'essais, liaison non réglée, signature refusée, indisponible…
// 401 sans session valide.
// Réservé au titulaire (rôle « proprietaire ») ; l'adresse e-mail transmise est celle de son compte, vérifiée.
// L'adresse et le secret de Quittancio se saisissent dans l'administration (clés « quittancio_url » et « quittancio_secret ») :
// tant qu'ils manquent, tout est inerte (motif « non_regle »). Aucun secret ne sort de cette fonction.
//
// Pas encore déployée. Déploiement (par le propriétaire) : supabase functions deploy quittancio-relier
// Variables fournies par Supabase : SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY. SITE_URL pour le CORS.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { adresseBase, construireDemandeLiaison, lireReponseLiaison, MESSAGES_LIAISON, normaliserCode, poster } from '../_partage/quittancio.ts';

const ORIGINE = Deno.env.get('SITE_URL') ?? 'https://constatio.fr';
const ENTETES = {
  'Access-Control-Allow-Origin': ORIGINE,
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};
const json = (statut: number, corps: unknown) => new Response(JSON.stringify(corps), { status: statut, headers: ENTETES });
const lu = <T>(r: { data: T; error: { message: string } | null }): T => { if (r.error) throw new Error(r.error.message); return r.data; };

Deno.serve(async (requete) => {
  if (requete.method === 'OPTIONS') return new Response(null, { status: 204, headers: ENTETES });
  if (requete.method !== 'POST') return json(405, { statut: 'erreur', motif: 'methode' });
  try {
    const autorisation = requete.headers.get('Authorization');
    if (!autorisation) return json(401, { statut: 'erreur', motif: 'session' });
    const url = Deno.env.get('SUPABASE_URL')!;
    const appelant = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { auth: { persistSession: false }, global: { headers: { Authorization: autorisation } } });
    const { data: { user } } = await appelant.auth.getUser();
    if (!user) return json(401, { statut: 'erreur', motif: 'session' });
    const service = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

    const corps = await requete.json().catch(() => ({}));
    const code = normaliserCode((corps as { code?: unknown }).code);
    if (!code) return json(200, { statut: 'erreur', motif: 'code', message: 'Le code se compose de dix caractères, par exemple K3M9Z-BXD4T.' });
    if (!user.email || !user.email_confirmed_at) return json(200, { statut: 'erreur', motif: 'email', message: 'Confirmez d’abord l’adresse e-mail de votre compte (lien reçu à l’inscription).' });

    // Le titulaire seulement : un collaborateur ou un administrateur d'équipe ne relie pas le compte.
    const membres = lu(await service.from('organisation_membres').select('organisation_id').eq('user_id', user.id).eq('role', 'proprietaire').order('created_at').limit(1)) ?? [];
    const organisation = (membres[0] as { organisation_id: string } | undefined)?.organisation_id;
    if (!organisation) return json(200, { statut: 'erreur', motif: 'titulaire', message: 'Seul le titulaire du compte peut le relier à Quittancio.' });
    const deja = lu(await service.from('liaison_quittancio').select('nom_compte').eq('organisation_id', organisation).maybeSingle());
    if (deja) return json(200, { statut: 'erreur', motif: 'deja_reliee', message: `Ce compte est déjà relié à ${deja.nom_compte}. Déliez-le d’abord pour en choisir un autre.` });

    const cles = lu(await service.rpc('cles_quittancio')) as { url: string | null; secret: string | null };
    const base = adresseBase(cles.url);
    if (!base || !cles.secret) return json(200, { statut: 'erreur', motif: 'non_regle', message: 'La liaison avec Quittancio n’est pas encore activée. Réessayez plus tard.' });

    const demande = construireDemandeLiaison({ code, compte: { id: organisation, email: user.email } });
    if (!demande) return json(200, { statut: 'erreur', motif: 'code', message: 'Le code se compose de dix caractères, par exemple K3M9Z-BXD4T.' });
    const reponse = await poster(base, 'relier', cles.secret, demande.corps);
    const issue = lireReponseLiaison(reponse.http, reponse.corps);

    if (issue.issue === 'ok') {
      lu(await service.rpc('quittancio_relier_enregistrer', { p_org: organisation, p_user: user.id, p_email: user.email, p_nom_compte: issue.nomCompte }));
      return json(200, { statut: 'ok', compte: issue.nomCompte });
    }
    if (issue.issue === 'refuse') {
      await service.rpc('quittancio_relier_refuse', { p_org: organisation, p_user: user.id, p_motif: 'code' });
      return json(200, { statut: 'refuse', message: 'Code inconnu, expiré ou déjà utilisé. Demandez-en un nouveau dans Quittancio.' });
    }
    // On ne journalise jamais le code ni le secret, seulement l'issue.
    console.error('quittancio-relier : issue', issue.issue, 'http', reponse.http);
    return json(200, { statut: 'erreur', motif: issue.issue, message: MESSAGES_LIAISON[issue.issue] });
  } catch (e) {
    console.error('quittancio-relier', e instanceof Error ? e.message : e);
    return json(500, { statut: 'erreur', motif: 'interne', message: 'Une erreur est survenue. Réessayez dans un instant.' });
  }
});
