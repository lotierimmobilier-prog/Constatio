import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { EnteteEdl, useVerrou } from '../../components/EnteteEdl';
import { Bouton, Carte, Champ, Liste, classesBouton } from '../../components/ui';
import { Photos } from '../../components/Photos';
import { assurerLocal } from '../../lib/edl';
import { local } from '../../lib/local';
import type { Photo } from '../../lib/photos';

type Nature = 'cle' | 'badge' | 'bip' | 'telecommande' | 'carte' | 'autre';
interface Cle { id: string; nature: Nature; nombre: number; destination: string; ordre: number; origine_id?: string | null; nombre_entree?: number | null }
const NATURES: Record<Nature, string> = { cle: 'Clé', badge: 'Badge', bip: 'Bip', telecommande: 'Télécommande', carte: 'Carte', autre: 'Autre' };
// Les trousseaux les plus courants, pour ajouter d'un geste.
const COURANTS: { nature: Nature; destination: string }[] = [
  { nature: 'cle', destination: 'Porte d’entrée du logement' },
  { nature: 'cle', destination: 'Porte de l’immeuble' },
  { nature: 'cle', destination: 'Boîte aux lettres' },
  { nature: 'badge', destination: 'Accès immeuble' },
  { nature: 'telecommande', destination: 'Parking ou portail' },
  { nature: 'cle', destination: 'Cave' },
];

/** Détail et destination des clés et de tout autre moyen d'accès (décret n° 2016-382, art. 2). */
export function EdlCles() {
  const { id, verrouille } = useVerrou();
  const [cles, setCles] = useState<Cle[] | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [organisationId, setOrganisationId] = useState('');
  const [sortie, setSortie] = useState(false);
  const minuteurs = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const touche = useRef(false);

  const charger = useCallback(async () => {
    // Si le serveur apporte du neuf (saisie faite sur un autre appareil), on relit — sauf si l'on a déjà commencé à saisir ici.
    await assurerLocal(id, () => { if (!touche.current) void charger(); });
    setCles(await local.lister<Cle>('edl_cles', 'edl_id', id));
    setPhotos((await local.lister<Photo>('edl_photos', 'edl_id', id)).filter((p) => p.objet === 'cles'));
    const edl = await local.lire<{ organisation_id: string; type: string }>('edl', id);
    setOrganisationId(edl?.organisation_id ?? '');
    setSortie(edl?.type === 'sortant');
  }, [id]);
  useEffect(() => { void charger(); }, [charger]);

  if (!cles) return <p className="text-center text-discret">Chargement…</p>;

  async function ajouter(nature: Nature, destination: string) {
    const ligne = { id: crypto.randomUUID(), edl_id: id, nature, nombre: 1, destination, ordre: cles!.length ? Math.max(...cles!.map((c) => c.ordre)) + 1 : 0 };
    await local.inserer('edl_cles', ligne, 'Clé');
    setCles([...cles!, ligne]);
  }
  async function modifier(cleId: string, champs: Partial<Cle>) {
    touche.current = true;
    setCles((l) => l!.map((c) => (c.id === cleId ? { ...c, ...champs } : c)));
    await local.modifier('edl_cles', cleId, champs, 'Clé');
  }
  // La destination s'enregistre peu après la dernière frappe, sans attendre que
  // l'on quitte le champ : sur téléphone, on passe souvent à l'écran suivant sans le faire.
  function saisirDestination(cleId: string, destination: string) {
    touche.current = true;
    setCles((l) => l!.map((c) => (c.id === cleId ? { ...c, destination } : c)));
    clearTimeout(minuteurs.current.get(cleId));
    minuteurs.current.set(cleId, setTimeout(() => void local.modifier('edl_cles', cleId, { destination: destination.trim() }, 'Clé'), 300));
  }
  async function retirer(cleId: string) {
    await local.supprimer('edl_cles', cleId, 'Clé');
    setCles((l) => l!.filter((c) => c.id !== cleId));
  }

  const total = cles.reduce((s, c) => s + c.nombre, 0);
  const reprises = cles.filter((c) => c.nombre_entree != null);
  const attendus = sortie && reprises.length ? reprises.reduce((s, c) => s + (c.nombre_entree ?? 0), 0) : null;
  const restants = COURANTS.filter((x) => !cles.some((c) => c.destination === x.destination));

  return (
    <>
      <EnteteEdl id={id} titre="Clés et accès" verrouille={verrouille}
        intro={sortie ? 'Notez chaque clé, badge ou télécommande restitué par le locataire. Ce qui avait été remis à l’entrée est rappelé : un écart est signalé sur le document.'
          : 'Notez chaque clé, badge ou télécommande remis au locataire, avec ce qu’il ouvre. C’est ce qui sera réclamé à la sortie.'} />
      <p className="text-sm font-semibold" data-testid="total-cles">{total} élément{total > 1 ? 's' : ''} {sortie ? `restitué${total > 1 ? 's' : ''}` : 'remis'}{sortie && attendus !== null ? ` sur ${attendus} remis à l’entrée` : ''}</p>

      {cles.map((c) => (
        <Carte key={c.id} className="!gap-3">
          <fieldset disabled={verrouille} className="flex flex-col gap-3">
            <div className="grid grid-cols-[1fr_auto] items-end gap-3">
              <Liste id={`nature-${c.id}`} libelle="Nature" value={c.nature} onChange={(e) => modifier(c.id, { nature: e.target.value as Nature })}>
                {(Object.keys(NATURES) as Nature[]).map((n) => <option key={n} value={n}>{NATURES[n]}</option>)}
              </Liste>
              <div className="flex items-center gap-2" role="group" aria-label={`${sortie ? 'Nombre restitué' : 'Nombre'} : ${c.destination}`}>
                <button type="button" aria-label="Un de moins" disabled={c.nombre <= (sortie && c.nombre_entree != null ? 0 : 1)} onClick={() => modifier(c.id, { nombre: c.nombre - 1 })} className="h-12 w-12 rounded-xl border-2 border-trait text-xl font-bold disabled:opacity-40">−</button>
                <span className="w-8 text-center font-titre text-xl font-bold tabular-nums" data-testid="nombre">{c.nombre}</span>
                <button type="button" aria-label="Un de plus" onClick={() => modifier(c.id, { nombre: c.nombre + 1 })} className="h-12 w-12 rounded-xl border-2 border-trait text-xl font-bold">+</button>
              </div>
            </div>
            <Champ id={`dest-${c.id}`} libelle="Ce qu’il ouvre" value={c.destination} onChange={(e) => saisirDestination(c.id, e.target.value)} />
            {sortie && c.nombre_entree != null && (
              <p className={`rounded-xl px-3 py-2 text-sm ${c.nombre < c.nombre_entree ? 'bg-fond font-semibold text-mauvais' : 'bg-creux'}`} data-testid="ecart-cle">
                Remis à l’entrée : {c.nombre_entree}. Restitué : {c.nombre}.{' '}
                {c.nombre < c.nombre_entree ? `Il en manque ${c.nombre_entree - c.nombre}.` : c.nombre > c.nombre_entree ? `${c.nombre - c.nombre_entree} de plus qu’à l’entrée.` : 'Aucun écart.'}
              </p>
            )}
            {!(sortie && c.nombre_entree != null) && <button type="button" className="self-start text-sm font-semibold text-hs underline-offset-4 hover:underline" onClick={() => retirer(c.id)}>Retirer</button>}
          </fieldset>
        </Carte>
      ))}

      {!verrouille && (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold">Ajouter</p>
          <div className="flex flex-wrap gap-2">
            {restants.map((x) => (
              <button key={x.destination} type="button" onClick={() => ajouter(x.nature, x.destination)} className="min-h-[44px] rounded-full border-2 border-marque px-3 text-sm font-semibold text-marque">
                + {x.destination}
              </button>
            ))}
          </div>
          <Bouton variante="contour" onClick={() => ajouter('cle', '')}>Autre clé ou accès</Bouton>
        </div>
      )}
      {cles.length > 0 && (
        <Carte>
          <h2 className="text-lg font-bold">Photo du trousseau</h2>
          <p className="text-sm text-discret">{sortie ? 'Obligatoire. Étalez toutes les clés, badges et télécommandes restitués sur une surface claire et photographiez-les ensemble : c’est la preuve de ce qui a été rendu.'
            : 'Obligatoire. Étalez toutes les clés, badges et télécommandes remis sur une surface claire et photographiez-les ensemble : c’est la preuve de ce qui devra être rendu à la sortie.'}</p>
          {photos.length === 0 && !verrouille && <p className="rounded-r-xl border-l-4 border-mauvais bg-fond px-3 py-2 text-sm font-semibold" data-testid="trousseau-manquant">Il manque la photo du trousseau.</p>}
          <fieldset disabled={verrouille}>
            <Photos edl={{ id, organisation_id: organisationId }} cible={{ objet: 'cles' }} photos={photos} quoi="trousseau de clés" verrouille={verrouille} onChange={setPhotos} />
          </fieldset>
        </Carte>
      )}
      <Link to={`/app/edl/${id}/controles`} className={classesBouton('plein')}>Continuer : contrôles</Link>
    </>
  );
}
