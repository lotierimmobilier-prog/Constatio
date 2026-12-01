// Envoie à Quittancio les états des lieux signés (table « quittancio_envois »).
//   { action: 'expedier' }   appelée par la base (secret « x-releve ») : à chaque état des lieux signé d'un compte relié,
//                            puis toutes les quinze minutes pour ce qui attend encore.
// Pour chaque ligne : l'exemplaire SIGNÉ (pdf_signe_path), son empreinte contrôlée, puis POST {base}/documents, signé (_partage/quittancio.ts).
//   - 200 recu | deja | refuse | ignore : définitif, journalisé ;
//   - 200 inconnu : Quittancio ne connaît plus ce compte : nouvel essai tous les quarts d'heure pendant 14 jours, puis abandon ;
//   - 400 / 413 : abandon (renvoyer à l'identique ne changerait rien) ; 401 / 503 / réseau : réessai limité (12 essais).
// L'identifiant du message vient de l'état des lieux : un rejeu ne crée jamais de doublon chez Quittancio.
// PDF plus lourd que la limite (2 Mo par défaut, réglable dans l'administration) : rien n'est envoyé ; le motif et la taille sont
// journalisés (ligne de la file + journal de l'état des lieux) et un administrateur peut relancer l'envoi après réglage.
// En mode test (ou compte de recette) : le message part avec « test: true ». Quittancio contrôle la signature et la forme, ne range
// rien et répond « ignore » : c'est un contrôle de bout en bout. Tant que l'adresse ou le secret de Quittancio manque : la file
// attend, sans consommer d'essai, quel que soit le mode. Si le compte a été délié entre-temps : la ligne est abandonnée.
// À déployer sans vérification de session (verify_jwt = false) : la base n'en a pas.
// Pas encore déployée. Déploiement (par le propriétaire) : supabase functions deploy quittancio --no-verify-jwt
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { adresseBase, construireMessageEdl, decider, interpreterReponse, limitePdf, poster, type Decision, type EdlAEnvoyer, type Motif } from '../_partage/quittancio.ts';

const LOT = 5; // PDF de 2 Mo au plus : peu à la fois, pour tenir dans le temps et la mémoire d'une fonction
const json = (statut: number, corps: unknown) => new Response(JSON.stringify(corps), { status: statut, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const lu = <T>(r: { data: T; error: { message: string } | null }): T => { if (r.error) throw new Error(r.error.message); return r.data; };

interface Ligne { id: string; edl_id: string; organisation_id: string; message_id: string; cree_le: string; relance_le: string | null; tentatives: number; echecs: number }
interface Releve { octets?: number; essai?: boolean }

/** Écrit la décision dans la ligne, et une trace dans le journal de l'état des lieux (sans contenu). */
async function conclure(service: SupabaseClient, l: Ligne, d: Decision, detail: Record<string, unknown> = {}, releve: Releve = {}) {
  const maintenant = new Date().toISOString();
  // La taille du PDF et le caractère d'essai ne s'écrivent que lorsqu'ils sont connus : un échec avant lecture ne les efface pas.
  const mesure = { ...(releve.octets !== undefined ? { octets: releve.octets } : {}), ...(releve.essai !== undefined ? { essai: releve.essai } : {}) };
  if (d.statut === 'attente') {
    lu(await service.from('quittancio_envois').update({ prochain_essai: d.prochain.toISOString(), echecs: d.echecs, note: d.note, motif: d.motif, ...mesure }).eq('id', l.id));
    return;
  }
  lu(await service.from('quittancio_envois').update(d.statut === 'envoye'
    ? { statut: 'envoye', resultat: d.resultat, termine_le: maintenant, note: d.note, motif: null, ...mesure }
    : { statut: 'abandonne', termine_le: maintenant, note: d.note.slice(0, 300), motif: d.motif, ...mesure }).eq('id', l.id));
  await service.from('edl_journal').insert({ edl_id: l.edl_id, evenement: d.statut === 'envoye' ? 'quittancio_envoye' : 'quittancio_abandonne',
    details: { message: l.message_id, resultat: d.statut === 'envoye' ? d.resultat : null, motif: d.statut === 'abandonne' ? d.note : null, ...mesure, ...detail } });
}

async function traiter(service: SupabaseClient, l: Ligne, o: { base: string; secret: string; test: boolean; maxOctets: number }): Promise<'envoye' | 'attente' | 'abandonne'> {
  const abandon = async (note: string, motif: Motif, detail: Record<string, unknown> = {}, releve: Releve = {}) => { await conclure(service, l, { statut: 'abandonne', note, motif }, detail, releve); return 'abandonne' as const; };

  const liaison = lu(await service.from('liaison_quittancio').select('email').eq('organisation_id', l.organisation_id).maybeSingle());
  if (!liaison) return abandon('liaison retirée', 'liaison_retiree');
  const edl = lu(await service.from('edl').select('id, organisation_id, logement_id, type, statut, date_edl, pdf_signe_path, pdf_signe_sha256').eq('id', l.edl_id).maybeSingle());
  if (!edl || edl.statut !== 'signe' || !edl.pdf_signe_path) return abandon('pas d’exemplaire signé à envoyer', 'sans_document');
  const logement = lu(await service.from('logements').select('adresse, code_postal, ville').eq('id', edl.logement_id).single()) as { adresse: string; code_postal: string; ville: string };
  const parties = (lu(await service.from('edl_parties').select('prenom, nom').eq('edl_id', edl.id).eq('role', 'locataire').order('ordre')) ?? []) as { prenom: string | null; nom: string }[];

  const fichier = await service.storage.from('edl').download(edl.pdf_signe_path);
  if (!fichier.data) throw new Error(`exemplaire signé illisible : ${fichier.error?.message}`);
  const pdf = new Uint8Array(await fichier.data.arrayBuffer());

  const a: EdlAEnvoyer = { edlId: edl.id, type: edl.type, dateEdl: edl.date_edl, compte: { id: l.organisation_id, email: liaison.email }, logement, locataires: parties };
  const message = await construireMessageEdl(a, pdf, { test: o.test, maxOctets: o.maxOctets });
  // Trop lourd : la taille est gardée, pour que l'administration puisse régler la limite puis relancer.
  if (!message.ok) return abandon(`non envoyé : ${message.detail}`, message.motif, { motif_code: message.motif, limite: o.maxOctets }, { octets: message.octets, essai: o.test });
  // On n'envoie que l'exemplaire dont l'empreinte est conservée.
  if (edl.pdf_signe_sha256 && message.sha256 !== edl.pdf_signe_sha256) return abandon('non envoyé : l’exemplaire signé ne correspond plus à son empreinte', 'empreinte', {}, { octets: message.octets });

  const reponse = await poster(o.base, 'documents', o.secret, message.corps);
  // Le délai de quatorze jours d'un compte inconnu repart d'un renvoi manuel.
  const decision = decider(interpreterReponse(reponse.http, reponse.corps), { creeLe: new Date(l.relance_le ?? l.cree_le), echecs: l.echecs });
  await conclure(service, l, decision, { http: reponse.http, essai: o.test }, { octets: message.octets, essai: o.test });
  return decision.statut;
}

Deno.serve(async (requete) => {
  if (requete.method !== 'POST') return json(405, { statut: 'refuse' });
  try {
    const service = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const attendu = lu(await service.rpc('cle_releve')) as string | null;
    if (!attendu || requete.headers.get('x-releve') !== attendu) return json(401, { statut: 'refuse', motif: 'session' });

    const cles = lu(await service.rpc('cles_quittancio')) as { mode_test: boolean; url: string | null; secret: string | null; pdf_max_octets?: number };
    const file = (lu(await service.from('quittancio_envois').select('id, edl_id, organisation_id, message_id, cree_le, relance_le, tentatives, echecs')
      .eq('statut', 'attente').lte('prochain_essai', new Date().toISOString()).order('cree_le').limit(LOT)) ?? []) as Ligne[];
    // Pas encore réglé : la file attend, sans consommer d'essai (la tâche planifiée repassera). Vrai aussi en mode test :
    // sans adresse ni secret, il n'y a rien à contrôler.
    const base = adresseBase(cles.url);
    if (!base || !cles.secret) return json(200, { statut: 'ok', en_attente: file.length, motif: 'quittancio_non_regle' });
    const maxOctets = limitePdf(cles.pdf_max_octets);

    const bilan = { envoyes: 0, essais: 0, abandonnes: 0, a_reessayer: 0, echecs: 0 };
    for (const l of file) {
      // La ligne est prise avant l'envoi : deux appels simultanés n'envoient pas deux fois le même message.
      const prise = lu(await service.from('quittancio_envois').update({ tentatives: l.tentatives + 1 }).eq('id', l.id).eq('tentatives', l.tentatives).eq('statut', 'attente').select('id'));
      if (!prise?.length) continue;
      try {
        const org = lu(await service.from('organisations').select('est_test').eq('id', l.organisation_id).maybeSingle());
        // Mode test ou compte de recette : le message part marqué « test », Quittancio le contrôle et ne range rien.
        const test = cles.mode_test || org?.est_test === true;
        const issue = await traiter(service, l, { base, secret: cles.secret, test, maxOctets });
        if (issue === 'envoye') { if (test) bilan.essais++; else bilan.envoyes++; } else if (issue === 'abandonne') bilan.abandonnes++; else bilan.a_reessayer++;
      } catch (e) {
        // Échec technique (stockage, base) : compté comme un échec, limité comme les autres.
        bilan.echecs++;
        console.error('quittancio', l.id, e instanceof Error ? e.message : e);
        const d = decider({ sort: 'echec', motif: String(e instanceof Error ? e.message : e).slice(0, 200) }, { creeLe: new Date(l.relance_le ?? l.cree_le), echecs: l.echecs });
        await conclure(service, l, d).catch((x) => console.error('quittancio : note impossible', x));
      }
    }
    return json(200, { statut: 'ok', traites: file.length, ...bilan });
  } catch (e) {
    console.error('quittancio', e);
    return json(500, { statut: 'erreur' });
  }
});
