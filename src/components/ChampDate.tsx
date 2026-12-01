import { useEffect, useRef, useState } from 'react';
import { Champ } from './ui';

/** Une date complète et plausible (« 2026-11-30 ») : pas une saisie en cours comme « 0002-11-30 ». */
export function dateComplete(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const a = Number(m[1]), d = new Date(`${v}T12:00:00Z`);
  return a >= 1990 && a <= 2100 && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/**
 * Champ de date à enregistrement automatique. Tant que l'utilisateur tape, sa saisie n'est ni enregistrée à chaque
 * frappe ni réécrite : taper « 30112026 » au clavier donne bien le 30/11/2026. L'enregistrement se fait quand la
 * date est complète et que la frappe s'est arrêtée, ou en quittant le champ.
 */
export function ChampDate({ id, libelle, valeur, aide, disabled, facultative = false, onEnregistrer }: {
  id: string; libelle: string; valeur: string; aide?: string; disabled?: boolean; facultative?: boolean; onEnregistrer: (jour: string) => void | Promise<void>;
}) {
  const [saisie, setSaisie] = useState(valeur);
  const actif = useRef(false);
  const enregistree = useRef(valeur);
  const minuteur = useRef<ReturnType<typeof setTimeout>>();
  // La valeur venue d'ailleurs (chargement, autre appareil) ne remplace la saisie que hors du champ.
  useEffect(() => { enregistree.current = valeur; if (!actif.current) setSaisie(valeur); }, [valeur]);
  useEffect(() => () => clearTimeout(minuteur.current), []);

  const enregistrer = (v: string) => {
    clearTimeout(minuteur.current);
    if (v === enregistree.current) return;
    if (v === '' ? !facultative : !dateComplete(v)) return;
    enregistree.current = v;
    void onEnregistrer(v);
  };
  return (
    <Champ id={id} libelle={libelle} type="date" disabled={disabled} value={saisie} aide={aide}
      erreur={saisie && !dateComplete(saisie) && !actif.current ? 'Cette date n’est pas valide.' : undefined}
      onFocus={() => { actif.current = true; }}
      onChange={(e) => {
        const v = e.target.value;
        setSaisie(v);
        clearTimeout(minuteur.current);
        // Date complète : on attend que la frappe s'arrête (l'année se tape chiffre par chiffre).
        if (dateComplete(v)) minuteur.current = setTimeout(() => enregistrer(v), 900);
      }}
      onBlur={(e) => { actif.current = false; enregistrer(e.target.value); if (!e.target.value && !facultative) setSaisie(enregistree.current); }} />
  );
}
