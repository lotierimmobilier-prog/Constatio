import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { EnteteEdl, useVerrou } from '../../components/EnteteEdl';
import { Alerte as Avis, classesBouton } from '../../components/ui';
import { photosObligatoires, type Alerte, type PhotoObligatoire } from '../../lib/controles';
import { chargerEdl, controlerEdl } from '../../lib/edl';
import { ajouterPhotos } from '../../lib/photos';

/** Chaque alerte renvoie à l'étape à corriger. */
export function EdlControles() {
  const { id, verrouille } = useVerrou();
  const [alertes, setAlertes] = useState<Alerte[] | null>(null);
  const [organisationId, setOrganisationId] = useState('');
  const [enCours, setEnCours] = useState<number | null>(null);
  const [refus, setRefus] = useState(false);
  const [photos, setPhotos] = useState<PhotoObligatoire[]>([]);
  const controler = useCallback(async () => {
    const r = await controlerEdl(id);
    setPhotos(r ? photosObligatoires(r.donnees) : []);
    setAlertes(r?.alertes ?? []);
  }, [id]);
  useEffect(() => { void chargerEdl(id, () => void controler()).then((fiche) => { setOrganisationId(fiche?.edl.organisation_id ?? ''); return controler(); }); }, [id, controler]);

  /** La photo demandée se prend ici même : elle est rangée au bon endroit, et la liste se met à jour. */
  async function prendre(a: Alerte, i: number, fichiers: FileList | null) {
    if (!fichiers?.length || !a.photo) return;
    setEnCours(i); setRefus(false);
    const r = await ajouterPhotos({ id, organisation_id: organisationId }, a.photo, [...fichiers], a.message.split(' : ')[0]);
    setRefus(r.ajoutees.length === 0);
    setEnCours(null);
    await controler();
  }
  if (!alertes) return <p className="text-center text-discret">Chargement…</p>;

  const bloquants = alertes.filter((a) => a.niveau === 'bloquant');
  const conseils = alertes.filter((a) => a.niveau === 'conseil');
  const ligne = (a: Alerte, i: number) => (
    <li key={i} className={`rounded-r-xl border-l-4 bg-surface px-3 py-2 ${a.niveau === 'bloquant' ? 'border-mauvais' : 'border-repere'}`}>
      <p>{a.message}</p>
      {a.photo && !verrouille && (
        <label className={`${classesBouton('repere')} my-2 cursor-pointer ${enCours !== null ? 'opacity-50' : ''}`}>
          {enCours === i ? 'Enregistrement…' : 'Prendre la photo maintenant'}
          <input type="file" accept="image/*" capture="environment" multiple className="sr-only" disabled={enCours !== null} onChange={(e) => void prendre(a, i, e.target.files)} data-testid="photo-demandee" />
        </label>
      )}
      <Link to={`/app/edl/${id}${a.vers ? `/${a.vers}` : ''}`} className="text-sm font-semibold text-marque underline underline-offset-4">{a.action}</Link>
    </li>
  );

  return (
    <>
      <EnteteEdl id={id} titre="Contrôles" intro="Ce qui manque pour que l’état des lieux soit complet au sens du décret du 30 mars 2016." verrouille={verrouille} />
      {/* Annoncées dès le début : on ne découvre pas en fin de visite qu'il manque une photo. */}
      {photos.length > 0 && (
        <section className="rounded-2xl border border-trait bg-surface p-4" data-testid="photos-obligatoires">
          <h2 className="font-bold">Photos obligatoires</h2>
          <p className="text-sm text-discret">Le document ne peut pas être généré sans elles. Prenez-les au fil de la visite.</p>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {photos.map((p) => (
              <li key={p.libelle} className="flex items-baseline justify-between gap-3">
                <span><span className="font-semibold">{p.libelle}</span> : {p.detail}</span>
                <span className={`whitespace-nowrap font-semibold ${p.faite ? 'text-neuf' : 'text-mauvais'}`}>{p.faite ? 'Fait' : 'À prendre'}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {refus && <Avis>Ce fichier n’a pas pu être lu : ce n’est pas une image, ou son format n’est pas pris en charge par ce téléphone.</Avis>}
      {bloquants.length === 0 ? (
        <p className="rounded-r-xl border-l-4 border-neuf bg-surface px-3 py-2 font-semibold" data-testid="verdict">Toutes les mentions obligatoires sont renseignées.</p>
      ) : (
        <>
          <h2 className="text-lg font-bold" data-testid="verdict">{bloquants.length} point{bloquants.length > 1 ? 's' : ''} à corriger</h2>
          <ul className="flex flex-col gap-2">{bloquants.map(ligne)}</ul>
        </>
      )}
      {conseils.length > 0 && (
        <>
          <h2 className="mt-2 text-lg font-bold">Conseils</h2>
          <p className="text-sm text-discret">Ils ne bloquent pas le document, mais renforcent sa valeur de preuve.</p>
          <ul className="flex flex-col gap-2">{conseils.map(ligne)}</ul>
        </>
      )}
      <Link to={`/app/edl/${id}/apercu`} className={classesBouton('repere')} data-testid="vers-apercu">Voir l’aperçu</Link>
      <p className="text-center text-sm text-discret">L’aperçu est gratuit et fonctionne sans réseau. Le document définitif se génère à l’étape suivante.</p>
    </>
  );
}
