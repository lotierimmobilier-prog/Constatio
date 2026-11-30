import { useCallback, useEffect, useRef, useState } from 'react';
import { EnteteEdl, useVerrou } from '../../components/EnteteEdl';
import { Bouton, Champ } from '../../components/ui';
import { MOBILIER_DECRET } from '../../lib/controles';
import { assurerLocal } from '../../lib/edl';
import { local } from '../../lib/local';
import { ETATS, libelleEtat, type Etat } from '../../lib/trame';

interface Ligne { id: string; code_decret: string | null; libelle: string; quantite: number; etat: Etat | null; observations: string | null; ordre: number; origine_id?: string | null }

/** Inventaire du mobilier d'un meublé : la liste minimale du décret d'abord, le reste ensuite. */
export function EdlInventaire() {
  const { id, verrouille } = useVerrou();
  const [lignes, setLignes] = useState<Ligne[] | null>(null);
  const [nouveau, setNouveau] = useState('');
  // Sortie repartie d'une entrée : l'état et la quantité constatés à l'entrée, par meuble.
  const [origines, setOrigines] = useState<Map<string, Ligne>>(new Map());

  const touche = useRef(false);
  const charger = useCallback(async () => {
    await assurerLocal(id, () => { if (!touche.current) void charger(); });
    setLignes(await local.lister<Ligne>('edl_inventaire', 'edl_id', id));
    const edl = await local.lire<{ entree_id: string | null }>('edl', id);
    if (edl?.entree_id) {
      await assurerLocal(edl.entree_id).catch(() => undefined);
      setOrigines(new Map((await local.lister<Ligne>('edl_inventaire', 'edl_id', edl.entree_id)).map((l) => [l.id, l])));
    }
  }, [id]);
  useEffect(() => { void charger(); }, [charger]);

  if (!lignes) return <p className="text-center text-discret">Chargement…</p>;

  async function ajouter(nouveaux: { libelle: string; code: string | null }[]) {
    const depart = lignes!.length ? Math.max(...lignes!.map((l) => l.ordre)) + 1 : 0;
    const ajoutees: Ligne[] = nouveaux.map((x, i) => ({ id: crypto.randomUUID(), code_decret: x.code, libelle: x.libelle, quantite: 1, etat: null, observations: null, ordre: depart + i }));
    await local.inserer('edl_inventaire', ajoutees.map((l) => ({ ...l, edl_id: id })), 'Inventaire');
    setLignes([...lignes!, ...ajoutees]);
  }
  async function modifier(ligneId: string, champs: Partial<Ligne>) {
    touche.current = true;
    setLignes((l) => l!.map((x) => (x.id === ligneId ? { ...x, ...champs } : x)));
    await local.modifier('edl_inventaire', ligneId, champs, 'Inventaire');
  }
  /** D'un geste : « bon état » pour tout ce qui n'a pas encore d'état. Ce qui a déjà été noté n'est pas touché. */
  async function toutEnBonEtat() {
    const sansEtat = lignes!.filter((l) => !l.etat);
    setLignes((l) => l!.map((x) => (x.etat ? x : { ...x, etat: 'bon' })));
    for (const l of sansEtat) await local.modifier('edl_inventaire', l.id, { etat: 'bon' }, 'Inventaire');
  }
  async function retirer(ligneId: string) {
    await local.supprimer('edl_inventaire', ligneId, 'Inventaire');
    setLignes((l) => l!.filter((x) => x.id !== ligneId));
  }

  const manquants = MOBILIER_DECRET.filter((m) => !lignes.some((l) => l.code_decret === m.code));
  const RANG: Record<string, number> = { neuf: 0, bon: 1, usage: 2, mauvais: 3, hors_service: 4 };
  const origine = (l: Ligne) => (l.origine_id ? origines.get(l.origine_id) : undefined);
  /** Moins de meubles qu'à l'entrée, ou un état plus dégradé. */
  const ecart = (l: Ligne) => { const o = origine(l); return !!o && (l.quantite < o.quantite || (!!l.etat && !!o.etat && (RANG[l.etat] ?? 0) > (RANG[o.etat] ?? 0))); };
  const fiche = (l: Ligne) => (
    <li key={l.id} className="flex flex-col gap-2 rounded-2xl border border-trait bg-surface p-3" data-testid={`mobilier-${l.code_decret ?? 'libre'}`}>
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="block font-semibold">{l.libelle}</span>
          {origine(l) && <span className={`block text-sm ${ecart(l) ? 'font-semibold text-mauvais' : 'text-discret'}`} data-testid="mobilier-entree">À l’entrée : {origine(l)!.quantite} · {libelleEtat(origine(l)!.etat)}</span>}
        </span>
        <span className="flex items-center gap-1" role="group" aria-label={`Quantité : ${l.libelle}`}>
          <button type="button" aria-label="Un de moins" disabled={verrouille || l.quantite <= (origine(l) ? 0 : 1)} onClick={() => modifier(l.id, { quantite: l.quantite - 1 })} className="h-11 w-11 rounded-xl border-2 border-trait text-lg font-bold disabled:opacity-40">−</button>
          <span className="w-7 text-center font-bold tabular-nums">{l.quantite}</span>
          <button type="button" aria-label="Un de plus" disabled={verrouille} onClick={() => modifier(l.id, { quantite: l.quantite + 1 })} className="h-11 w-11 rounded-xl border-2 border-trait text-lg font-bold">+</button>
        </span>
      </div>
      <div role="group" aria-label={`État : ${l.libelle}`} className="grid grid-cols-5 gap-1.5">
        {ETATS.map((x) => {
          const actif = l.etat === x.id;
          return (
            <button key={x.id} type="button" disabled={verrouille} aria-pressed={actif} aria-label={x.label} title={x.label} onClick={() => modifier(l.id, { etat: actif ? null : x.id })}
              className={`min-h-[44px] rounded-xl border-2 text-sm font-bold ${actif ? `${x.classe} border-transparent text-surface` : 'border-trait text-discret'}`}>{x.court}</button>
          );
        })}
      </div>
      {!verrouille && !origine(l) && <button type="button" className="self-start text-sm font-semibold text-hs underline-offset-4 hover:underline" onClick={() => retirer(l.id)}>{l.code_decret ? 'Absent du logement' : 'Retirer'}</button>}
    </li>
  );

  return (
    <>
      <EnteteEdl id={id} titre="Inventaire du mobilier" intro="Un logement loué meublé doit comporter au moins onze équipements (décret n° 2015-981). S’il en manque un, le bail peut être requalifié en location vide." verrouille={verrouille} />

      <h2 className="text-lg font-bold">Équipements obligatoires</h2>
      <p className="text-sm" data-testid="decompte-decret">
        {manquants.length === 0 ? <span className="font-semibold text-neuf">Les 11 équipements sont présents.</span> : <span className="font-semibold text-mauvais">{MOBILIER_DECRET.length - manquants.length} sur 11 présents.</span>}
      </p>
      {!verrouille && lignes.some((l) => !l.etat) && (
        <Bouton variante="contour" onClick={toutEnBonEtat} data-testid="tout-bon-etat">Tout mettre en bon état (B) — {lignes.filter((l) => !l.etat).length} sans état</Bouton>
      )}
      <ul className="flex flex-col gap-2">{lignes.filter((l) => l.code_decret).map(fiche)}</ul>
      {!verrouille && manquants.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-discret">Touchez ce qui est présent dans le logement :</p>
          {manquants.map((m) => (
            <button key={m.code} type="button" onClick={() => ajouter([{ libelle: m.libelle, code: m.code }])} className="flex min-h-[48px] items-center justify-between gap-3 rounded-xl border-2 border-dashed border-trait px-3 text-left">
              <span>{m.libelle}</span><span className="whitespace-nowrap text-sm font-semibold text-marque">Présent</span>
            </button>
          ))}
          {manquants.length > 1 && <Bouton variante="contour" onClick={() => ajouter(manquants.map((m) => ({ libelle: m.libelle, code: m.code })))}>Tout est présent</Bouton>}
        </div>
      )}

      <h2 className="mt-2 text-lg font-bold">Autres meubles et équipements</h2>
      <ul className="flex flex-col gap-2">{lignes.filter((l) => !l.code_decret).map(fiche)}</ul>
      {!verrouille && (
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (nouveau.trim()) { void ajouter([{ libelle: nouveau.trim(), code: null }]); setNouveau(''); } }}>
          <div className="flex-1"><Champ id="nouveau-meuble" libelle="Ajouter" value={nouveau} onChange={(e) => setNouveau(e.target.value)} placeholder="Canapé, lave-linge, télévision…" /></div>
          <Bouton type="submit" variante="contour" className="!w-auto" disabled={!nouveau.trim()}>Ajouter</Bouton>
        </form>
      )}
    </>
  );
}
