// Envoie à Signabail les états des lieux signés nés d'un bail Signabail (table « signabail_envois »).
//   { action: 'expedier' }   appelée par la base (secret « x-releve ») : à chaque état des lieux signé concerné,
//                            puis toutes les quinze minutes pour ce qui attend encore.
// Pour chaque ligne : une adresse de téléchargement temporaire de l'exemplaire SIGNÉ et son empreinte, puis un
// message signé vers l'adresse de réception de Signabail (_partage/signabail-retour.ts). Le PDF ne transite pas
// dans le message : Signabail le télécharge et vérifie l'empreinte.
//   - 200 recu | deja | refuse | ignore : définitif, journalisé ;
//   - 200 inconnu : bail ou compte introuvable chez Signabail : nouvel essai tous les quarts d'heure pendant 14 jours ;
//   - 400 : abandon ; 401 / 503 / réseau : réessai limité (12 essais).
// En mode test (ou compte de recette) : le message part marqué « test », Signabail le contrôle et ne range rien.
// Tant que le secret partagé manque (administration, « Liaison avec Signabail ») : la file attend, sans consommer d'essai.
// À déployer sans vérification de session (verify_jwt = false) : la base n'en a pas.
// Pas encore déployée. Déploiement (par le propriétaire) : supabase functions deploy signabail-envoi --no-verify-jwt
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { decider, interpreterReponse, type Decision } from '../_partage/quittancio.ts';
import { adresseReception, construireMessageSignabail, DUREE_LIEN_SECONDES, envoyerASignabail } from '../_partage/signabail-retour.ts';

const LOT = 10;
const json = (statut: number, corps: unknown) => new Response(JSON.stringify(corps), { status: statut, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const lu = <T>(r: { data: T; error: { message: string } | null }): T => { if (r.error) throw new Error(r.error.message); return r.data; };

interface Ligne { id: string; edl_id: string; organisation_id: string; compte_id: string; bail_id: string; message_id: string; cree_le: string; tentatives: number; echecs: number }

/** Écrit la décision dans la ligne, et une trace dans le journal de l'état des lieux (sans contenu). */
async function conclure(service: SupabaseClient, l: Ligne, d: Decision, detail: Record<string, unknown> = {}) {
  const maintenant = new Date().toISOString();
  if (d.statut === 'attente') {
    lu(await service.from('signabail_envois').update({ prochain_essai: d.prochain.toISOString(), echecs: d.echecs, note: d.note }).eq('id', l.id));
    return;
  }
  lu(await service.from('signabail_envois').update(d.statut === 'envoye'
    ? { statut: 'envoye', resultat: d.resultat, termine_le: maintenant, note: d.note }
    : { statut: 'abandonne', termine_le: maintenant, note: d.note.slice(0, 300) }).eq('id', l.id));
  await service.from('edl_journal').insert({ edl_id: l.edl_id, evenement: d.statut === 'envoye' ? 'signabail_envoye' : 'signabail_abandonne',
    details: { message: l.message_id, resultat: d.statut === 'envoye' ? d.resultat : null, motif: d.statut === 'abandonne' ? d.note : null, ...detail } });
}

async function traiter(service: SupabaseClient, l: Ligne, o: { adresse: string; secret: string; test: boolean }): Promise<'envoye' | 'attente' | 'abandonne'> {
  const abandon = async (note: string) => { await conclure(service, l, { statut: 'abandonne', note } as Decision); return 'abandonne' as const; };
  const edl = lu(await service.from('edl').select('id, type, statut, date_edl, signe_le, pdf_signe_path, pdf_signe_sha256').eq('id', l.edl_id).maybeSingle());
  if (!edl || edl.statut !== 'signe' || !edl.pdf_signe_path || !edl.pdf_signe_sha256) return abandon('pas d’exemplaire signé à envoyer');
  // Le compte a été délié de Signabail entre-temps : on n'envoie plus rien pour lui.
  const org = lu(await service.from('organisations').select('signabail_compte_id').eq('id', l.organisation_id).maybeSingle());
  if (!org?.signabail_compte_id || org.signabail_compte_id !== l.compte_id) return abandon('compte délié de Signabail');

  const liste = await service.storage.from('edl').list(edl.pdf_signe_path.split('/').slice(0, -1).join('/'), { search: edl.pdf_signe_path.split('/').pop() });
  const octets = Number((liste.data ?? []).find((f) => edl.pdf_signe_path.endsWith(`/${f.name}`))?.metadata?.size ?? 0);
  const lien = await service.storage.from('edl').createSignedUrl(edl.pdf_signe_path, DUREE_LIEN_SECONDES);
  if (!lien.data?.signedUrl) throw new Error(`adresse de téléchargement impossible : ${lien.error?.message}`);

  const message = construireMessageSignabail({ edlId: edl.id, type: edl.type, dateEdl: edl.date_edl, signeLe: edl.signe_le, compteId: l.compte_id, bailId: l.bail_id,
    document: { url: lien.data.signedUrl, sha256: edl.pdf_signe_sha256, octets } }, { test: o.test });
  if (!message.ok) return abandon(`non envoyé : ${message.detail}`);

  const reponse = await envoyerASignabail(o.adresse, o.secret, message.corps);
  const decision = decider(interpreterReponse(reponse.http, reponse.corps), { creeLe: new Date(l.cree_le), echecs: l.echecs });
  // Les notes viennent d'un outil commun avec Quittancio : on y nomme le bon destinataire.
  if ('note' in decision && decision.note) decision.note = decision.note.replace(/Quittancio/g, 'Signabail').replace('compte pas encore relié chez Signabail', 'bail ou compte introuvable chez Signabail').replace('compte inconnu de Signabail', 'bail ou compte introuvable chez Signabail');
  await conclure(service, l, decision, { http: reponse.http, octets, essai: o.test });
  return decision.statut;
}

Deno.serve(async (requete) => {
  if (requete.method !== 'POST') return json(405, { statut: 'refuse' });
  try {
    const service = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const attendu = lu(await service.rpc('cle_releve')) as string | null;
    if (!attendu || requete.headers.get('x-releve') !== attendu) return json(401, { statut: 'refuse', motif: 'session' });

    const cles = lu(await service.rpc('cles_signabail_retour')) as { mode_test: boolean; url: string | null; secret: string | null };
    const file = (lu(await service.from('signabail_envois').select('id, edl_id, organisation_id, compte_id, bail_id, message_id, cree_le, tentatives, echecs')
      .eq('statut', 'attente').lte('prochain_essai', new Date().toISOString()).order('cree_le').limit(LOT)) ?? []) as Ligne[];
    const adresse = adresseReception(cles.url);
    if (!adresse || !cles.secret) return json(200, { statut: 'ok', en_attente: file.length, motif: 'signabail_non_regle' });

    const bilan = { envoyes: 0, essais: 0, abandonnes: 0, a_reessayer: 0, echecs: 0 };
    for (const l of file) {
      // La ligne est prise avant l'envoi : deux appels simultanés n'envoient pas deux fois le même message.
      const prise = lu(await service.from('signabail_envois').update({ tentatives: l.tentatives + 1 }).eq('id', l.id).eq('tentatives', l.tentatives).eq('statut', 'attente').select('id'));
      if (!prise?.length) continue;
      try {
        const org = lu(await service.from('organisations').select('est_test').eq('id', l.organisation_id).maybeSingle());
        const test = cles.mode_test || org?.est_test === true;
        const issue = await traiter(service, l, { adresse, secret: cles.secret, test });
        if (issue === 'envoye') { if (test) bilan.essais++; else bilan.envoyes++; } else if (issue === 'abandonne') bilan.abandonnes++; else bilan.a_reessayer++;
      } catch (e) {
        bilan.echecs++;
        console.error('signabail-envoi', l.id, e instanceof Error ? e.message : e);
        const d = decider({ sort: 'echec', motif: String(e instanceof Error ? e.message : e).slice(0, 200) }, { creeLe: new Date(l.cree_le), echecs: l.echecs });
        await conclure(service, l, d).catch((x) => console.error('signabail-envoi : note impossible', x));
      }
    }
    return json(200, { statut: 'ok', traites: file.length, ...bilan });
  } catch (e) {
    console.error('signabail-envoi', e);
    return json(500, { statut: 'erreur' });
  }
});
