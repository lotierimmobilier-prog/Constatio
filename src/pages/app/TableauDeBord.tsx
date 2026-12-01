import { useEffect, useState } from 'react';
import { useAuth } from '../../auth/AuthProvider';
import { Link } from 'react-router-dom';
import { Alerte, Carte, classesBouton } from '../../components/ui';
import { nommerLocataires, type EdlLigne, type Partie } from '../../lib/edl';
import { local } from '../../lib/local';
import { supabase } from '../../lib/supabase';

interface LigneEdl {
  id: string;
  type: 'entrant' | 'sortant' | 'releve';
  statut: 'brouillon' | 'termine' | 'signe';
  source?: string;
  date_edl: string;
  logements: { libelle: string; ville: string } | null;
}

const TYPES = { entrant: 'Entrée', sortant: 'Sortie', releve: 'Relevé d’état' } as const;
const STATUTS = {
  brouillon: { libelle: 'Brouillon', couleur: 'text-usage' },
  termine: { libelle: 'Terminé', couleur: 'text-mauvais' },
  signe: { libelle: 'Signé', couleur: 'text-neuf' },
} as const;

export function TableauDeBord() {
  const { profil, organisation, estAdmin } = useAuth();
  const [edl, setEdl] = useState<LigneEdl[] | null>(null);
  const [credits, setCredits] = useState<number | null>(null);
  // Le nom du locataire fait le titre de chaque carte : c'est par lui qu'on reconnaît un état des lieux.
  const [locataires, setLocataires] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!organisation) return;
    let actif = true;
    void (async () => {
      const lire = async () => {
        const logements = await local.lister<{ id: string; libelle: string; ville: string }>('logements', 'organisation_id', organisation.id);
        const lues = await local.lister<EdlLigne>('edl', 'organisation_id', organisation.id);
        const date = (e: EdlLigne) => e.updated_at ?? e._cree ?? e.date_edl;
        if (actif) setEdl(lues.sort((x, y) => date(y).localeCompare(date(x))).map((e) => ({ ...e, logements: logements.find((l) => l.id === e.logement_id) ?? null })));
        return lues;
      };
      // La liste connue de l'appareil s'affiche tout de suite ; celle du serveur la complète dès qu'elle arrive.
      if ((await local.lister('edl', 'organisation_id', organisation.id)).length) await lire();
      await local.tirerListe(organisation.id);
      const lignes = await lire();
      // D'abord ce que l'appareil connaît (sans réseau), puis la liste complète du serveur.
      const surAppareil: Record<string, string> = {};
      for (const e of lignes) { const n = nommerLocataires(await local.lister<Partie>('edl_parties', 'edl_id', e.id)); if (n) surAppareil[e.id] = n; }
      if (actif) setLocataires(surAppareil);
      if (!lignes.length) return;
      const { data } = await supabase.from('edl_parties').select('edl_id, role, prenom, nom, ordre').eq('role', 'locataire').in('edl_id', lignes.map((e) => e.id));
      if (!actif || !data) return;
      const duServeur: Record<string, string> = {};
      for (const e of lignes) { const n = nommerLocataires(data.filter((p) => p.edl_id === e.id) as Partie[]); if (n) duServeur[e.id] = n; }
      // Une saisie pas encore envoyée reste visible : la copie de l'appareil l'emporte.
      setLocataires((l) => ({ ...duServeur, ...l }));
    })();
    // Le solde de crédits ne se lit qu'en ligne ; hors connexion, on affiche le dernier connu.
    const cle = `constatio.credits.${organisation.id}`;
    supabase.from('credit_lots').select('restant').eq('organisation_id', organisation.id).gt('expire_le', new Date().toISOString()).then(({ data, error }) => {
      if (!actif) return;
      if (error) return setCredits(Number(localStorage.getItem(cle) ?? 0));
      const total = data.reduce((s, l) => s + l.restant, 0);
      localStorage.setItem(cle, String(total));
      setCredits(total);
    });
    return () => {
      actif = false;
    };
  }, [organisation]);

  return (
    <>
      <div className="flex items-end justify-between gap-3">
        <h1 className="text-2xl font-bold">Bonjour{profil?.prenom ? ` ${profil.prenom}` : ''}</h1>
{/* La facturation ne concerne que le titulaire et les administrateurs du compte. */}
        {estAdmin &&         <Link to="/app/credits" className="text-sm font-semibold text-marque underline underline-offset-4" data-testid="credits">
          {credits === null ? 'Crédits' : `${credits} crédit${credits > 1 ? 's' : ''}`}
        </Link>}
      </div>
      <Link to="/app/edl/nouveau" className={classesBouton('plein')}>
        Nouvel état des lieux
      </Link>
      {edl && edl.length === 0 && (
        <Carte>
          <h2 className="text-lg font-bold">Aucun état des lieux pour l’instant</h2>
          <p className="text-discret">
            Vos états des lieux apparaîtront ici, avec leur statut : brouillon, terminé, puis signé. Le brouillon est gratuit.
          </p>
          <Alerte ton="info">Sans état des lieux d’entrée précis, une retenue sur le dépôt de garantie est très difficile à justifier.</Alerte>
        </Carte>
      )}
      {edl?.map((e) => (
        <Link key={e.id} to={`/app/edl/${e.id}`} className="tuile flex flex-col gap-1 rounded-2xl border border-trait bg-surface p-4 hover:border-marque">
          <span className="flex items-center justify-between gap-3">
            <span className="min-w-0 truncate font-semibold" data-testid="titre-edl">{locataires[e.id] ?? e.logements?.libelle ?? 'Logement'}</span>
            <span className={`whitespace-nowrap rounded-full border border-current px-2 text-xs font-semibold ${STATUTS[e.statut].couleur}`}>
              {STATUTS[e.statut].libelle}
            </span>
          </span>
          <span className="text-sm text-discret">
            {TYPES[e.type]} · {locataires[e.id] && e.logements?.libelle ? `${e.logements.libelle} · ` : ''}{e.logements?.ville} · {new Date(e.date_edl).toLocaleDateString('fr-FR')}
            {e.source === 'signabail' && e.statut === 'brouillon' && <span className="font-semibold text-marque"> · offert avec votre bail Signabail</span>}
          </span>
        </Link>
      ))}
    </>
  );
}
