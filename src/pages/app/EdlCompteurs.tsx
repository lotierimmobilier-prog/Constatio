import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { EnteteEdl, useVerrou } from '../../components/EnteteEdl';
import { Photos } from '../../components/Photos';
import { Carte, Champ, classesBouton } from '../../components/ui';
import { chargerEdl } from '../../lib/edl';
import type { Photo } from '../../lib/photos';
import { CHAUFFAGE, COMPTEURS, EAU, type TypeCompteur } from '../../lib/controles';
import { alerteNumero, champsCompteur } from '../../lib/compteurs';
import { local } from '../../lib/local';

interface Ligne {
  absent: boolean;
  collectif: boolean;
  verifie: boolean;
  numero: string;
  double_tarif: boolean;
  index_1: string;
  index_2: string;
  emplacement: string;
}
const vide = (): Ligne => ({ absent: false, collectif: false, verifie: false, numero: '', double_tarif: false, index_1: '', index_2: '', emplacement: '' });
const ABSENCE: Record<TypeCompteur, string> = {
  electricite: 'Pas de compteur individuel',
  eau_froide: 'Pas de compteur individuel',
  eau_chaude: 'Pas de compteur d’eau chaude (ballon ou chaudière individuels, ou collectif sans comptage)',
  gaz: 'Pas de gaz dans le logement',
  chauffage: 'Chauffage individuel : rien à relever ici',
};
/** Les quatre énergies du décret, puis le chauffage collectif, facultatif. */
const CARTES = [...COMPTEURS, CHAUFFAGE];
const fr = (n: number | null) => (n === null ? '' : String(n).replace('.', ','));

/** Relevés des compteurs : chacun est relevé ou déclaré absent, jamais laissé vide. */
export function EdlCompteurs() {
  const { id, verrouille } = useVerrou();
  const [lignes, setLignes] = useState<Record<TypeCompteur, Ligne> | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [organisationId, setOrganisationId] = useState('');
  const [etat, setEtat] = useState<Partial<Record<TypeCompteur, 'ok' | 'saisie'>>>({});
  // Une erreur par champ : le reste du compteur s'enregistre quand même.
  const [erreurs, setErreurs] = useState<Partial<Record<TypeCompteur, { index_1?: string; index_2?: string }>>>({});
  // La dernière saisie connue, lue au moment d'enregistrer : deux champs quittés coup sur coup ne s'écrasent pas.
  const courantes = useRef<Record<TypeCompteur, Ligne> | null>(null);

  useEffect(() => {
    void (async () => {
      const fiche = await chargerEdl(id);
      setOrganisationId(fiche?.edl.organisation_id ?? '');
      setPhotos((await local.lister<Photo>('edl_photos', 'edl_id', id)).filter((p) => p.compteur_type));
      const data = await local.lister<{ type: TypeCompteur; absent: boolean; collectif?: boolean; verifie?: boolean; numero: string | null; double_tarif: boolean; index_1: number | null; index_2: number | null; emplacement: string | null }>('edl_compteurs', 'edl_id', id);
      const depart = Object.fromEntries(CARTES.map((c) => [c.type, vide()])) as Record<TypeCompteur, Ligne>;
      for (const c of data)
        depart[c.type] = { absent: c.absent, collectif: !!c.collectif, verifie: !!c.verifie, numero: c.numero ?? '', double_tarif: c.double_tarif, index_1: fr(c.index_1), index_2: fr(c.index_2), emplacement: c.emplacement ?? '' };
      courantes.current = depart;
      setLignes(depart);
    })();
  }, [id]);

  if (!lignes) return <p className="text-center text-discret">Chargement…</p>;

  /** Enregistre ce qui est valide ; un champ illisible garde son message et sa dernière valeur enregistrée. */
  async function enregistrer(type: TypeCompteur) {
    const l = courantes.current?.[type];
    if (!l) return;
    const { champs, erreurs: e } = champsCompteur(l);
    setErreurs((x) => ({ ...x, [type]: e }));
    await local.poser('edl_compteurs', { edl_id: id, type }, champs, `Compteur ${CARTES.find((c) => c.type === type)!.libelle.toLowerCase()}`);
    setEtat((x) => ({ ...x, [type]: Object.keys(e).length ? 'saisie' : 'ok' }));
  }
  const changer = (type: TypeCompteur, champs: Partial<Ligne>, sauver = false) => {
    const base = courantes.current ?? lignes!;
    const suivantes = { ...base, [type]: { ...base[type], ...champs } };
    courantes.current = suivantes;
    setLignes(suivantes);
    if (sauver) void enregistrer(type);
  };

  return (
    <>
      <EnteteEdl id={id} titre="Compteurs" intro="Relevez l’index affiché, sans les chiffres après la virgule s’ils sont en rouge. Un compteur absent se déclare, il ne se laisse pas vide." verrouille={verrouille} />
      {CARTES.map((c) => {
        const l = lignes[c.type];
        const k = c.type;
        return (
          <Carte key={k}>
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-lg font-bold">{c.libelle}</h2>
              <span className="text-sm font-semibold" data-testid={`etat-${k}`}>
                {etat[k] === 'ok' && <span className="text-neuf">Enregistré</span>}
              </span>
            </div>
            <fieldset disabled={verrouille} className="flex flex-col gap-3">
              <label className="flex items-start gap-3 text-sm">
                <input type="checkbox" checked={l.absent} onChange={(e) => changer(k, { absent: e.target.checked }, true)} className="mt-0.5 h-5 w-5 shrink-0 accent-[rgb(var(--marque))]" />
                <span>{ABSENCE[k]}</span>
              </label>
              {k === 'chauffage' && <p className="text-sm text-discret">Facultatif. À remplir si l’immeuble a un chauffage collectif avec un compteur de chaleur ou des répartiteurs sur les radiateurs.</p>}
              {!l.absent && EAU.includes(k) && (
                <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label={`Type de compteur : ${c.libelle}`}>
                  {[false, true].map((collectif) => (
                    <button key={String(collectif)} type="button" role="radio" aria-checked={l.collectif === collectif} onClick={() => changer(k, { collectif }, true)}
                      className={`min-h-[44px] rounded-xl border-2 px-3 text-sm ${l.collectif === collectif ? 'border-marque bg-creux font-semibold' : 'border-trait'}`}>
                      {collectif ? 'Compteur collectif' : 'Compteur individuel'}
                    </button>
                  ))}
                </div>
              )}
              {!l.absent && l.collectif && <p className="text-sm text-discret">Compteur de l’immeuble : l’index est facultatif. Relevez-le s’il est accessible.</p>}
              {!l.absent && (
                <>
                  {k === 'electricite' && (
                    <label className="flex items-start gap-3 text-sm">
                      <input type="checkbox" checked={l.double_tarif} onChange={(e) => changer(k, { double_tarif: e.target.checked }, true)} className="mt-0.5 h-5 w-5 shrink-0 accent-[rgb(var(--marque))]" />
                      <span>Double tarif : heures pleines et heures creuses</span>
                    </label>
                  )}
                  <div className={l.double_tarif ? 'grid grid-cols-2 gap-3' : ''}>
                    <Champ id={`i1-${k}`} libelle={l.double_tarif ? `Heures pleines (${c.unite})` : k === 'chauffage' ? 'Relevé du compteur de chaleur ou des répartiteurs' : `Index (${c.unite})`} inputMode="decimal" className="font-mono" value={l.index_1} erreur={erreurs[k]?.index_1}
                      onChange={(e) => changer(k, { index_1: e.target.value })} onBlur={() => enregistrer(k)} />
                    {l.double_tarif && (
                      <Champ id={`i2-${k}`} libelle={`Heures creuses (${c.unite})`} inputMode="decimal" value={l.index_2} erreur={erreurs[k]?.index_2}
                        onChange={(e) => changer(k, { index_2: e.target.value })} onBlur={() => enregistrer(k)} />
                    )}
                  </div>
                  {EAU.includes(k) && !l.collectif && (
                    <label className="flex items-start gap-3 rounded-xl border border-trait p-3 text-sm">
                      <input type="checkbox" checked={l.verifie} onChange={(e) => changer(k, { verifie: e.target.checked }, true)} className="mt-0.5 h-5 w-5 shrink-0 accent-[rgb(var(--marque))]" />
                      <span><span className="font-semibold">Compteur vérifié</span><span className="block text-discret">J’ai fait couler l’eau et ce compteur tourne : c’est bien celui du logement.</span></span>
                    </label>
                  )}
                  <Champ id={`num-${k}`} libelle="Numéro du compteur" value={l.numero} onChange={(e) => changer(k, { numero: e.target.value })} onBlur={() => enregistrer(k)}
                    aide={k === 'electricite' ? 'Ou le point de livraison (PDL, 14 chiffres).' : k === 'gaz' ? 'Ou le point de comptage et d’estimation (PCE, 14 chiffres).' : undefined} />
                  {alerteNumero(k, l.numero) && (
                    <p className={`-mt-1 text-sm ${alerteNumero(k, l.numero)!.ton === 'alerte' ? 'font-semibold text-usage' : 'text-neuf'}`} data-testid={`numero-${k}`}>{alerteNumero(k, l.numero)!.texte}</p>
                  )}
                  <div className="flex flex-col gap-1">
                    <span className="text-sm font-semibold">Photo du compteur</span>
                    <Photos edl={{ id, organisation_id: organisationId }} cible={{ compteur_type: k }} photos={photos.filter((p) => p.compteur_type === k)} quoi={`compteur ${c.libelle.toLowerCase()}`} verrouille={verrouille}
                      onChange={(suite) => setPhotos((toutes) => [...toutes.filter((p) => p.compteur_type !== k), ...suite])} />
                  </div>
                  <Champ id={`emp-${k}`} libelle="Emplacement" value={l.emplacement} onChange={(e) => changer(k, { emplacement: e.target.value })} onBlur={() => enregistrer(k)} placeholder="Palier, placard de l’entrée…" />
                </>
              )}
            </fieldset>
            {etat[k] === 'saisie' && <p className="text-sm text-discret" data-testid={`partiel-${k}`}>Le reste de ce compteur est enregistré. Corrigez le champ signalé pour enregistrer son index.</p>}
          </Carte>
        );
      })}
      <Link to={`/app/edl/${id}/cles`} className={classesBouton('plein')}>Continuer : remise des clés</Link>
    </>
  );
}
