// Statistiques des robots et des assistants IA, vues de l'administration : libellés et regroupements.
export type Famille = 'ia' | 'moteur' | 'reseau_social' | 'referencement' | 'autre';
export interface StatsRobots {
  jours: number; debut: string; fin: string; depuis: string | null; total: number; precedent: number;
  familles: Partial<Record<Famille, number>>; familles_precedent: Partial<Record<Famille, number>>;
  usages: Partial<Record<'entrainement' | 'recherche' | 'a_la_demande' | 'autre', number>>;
  robots: { robot: string; operateur: string; famille: Famille; usage: string | null; visites: number; pages: number; dernier: string }[];
  operateurs_ia: { operateur: string; visites: number; robots: number }[];
  par_jour: { jour: string; famille: Famille; n: number }[];
  pages_ia: { chemin: string; visites: number; robots: number }[];
  pages: { chemin: string; visites: number; robots: number }[];
}

/** Ordre fixe : une famille garde sa couleur quelle que soit la période. */
export const FAMILLES: { id: Famille; libelle: string; court: string; couleur: string }[] = [
  { id: 'ia', libelle: 'Assistants IA', court: 'IA', couleur: 'var(--serie-1)' },
  { id: 'moteur', libelle: 'Moteurs de recherche', court: 'Moteurs', couleur: 'var(--serie-2)' },
  { id: 'reseau_social', libelle: 'Aperçus de liens (messageries, réseaux)', court: 'Aperçus', couleur: 'var(--serie-3)' },
  { id: 'referencement', libelle: 'Outils de référencement', court: 'Référencement', couleur: 'var(--serie-4)' },
  { id: 'autre', libelle: 'Autres robots', court: 'Autres', couleur: 'var(--serie-5)' },
];
export const USAGES: Record<string, { libelle: string; court: string; aide: string }> = {
  a_la_demande: { libelle: 'À la demande d’un utilisateur', court: 'à la demande', aide: 'Quelqu’un a posé une question à l’assistant, qui est venu lire la page pour y répondre.' },
  recherche: { libelle: 'Indexation pour la recherche IA', court: 'recherche', aide: 'L’assistant référence la page pour pouvoir la citer dans ses réponses.' },
  entrainement: { libelle: 'Collecte pour l’entraînement', court: 'entraînement', aide: 'La page est lue pour entraîner de futurs modèles.' },
  autre: { libelle: 'Usage non précisé', court: 'non précisé', aide: '' },
};
export const PERIODES = [{ jours: 7, libelle: '7 jours' }, { jours: 30, libelle: '30 jours' }, { jours: 90, libelle: 'Trimestre' }, { jours: 365, libelle: 'Année' }] as const;

const jourUtc = (j: string) => new Date(`${j}T12:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
/** Le lundi de la semaine d'un jour. */
export const lundi = (j: string) => { const d = jourUtc(j); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return iso(d); };

export interface Tranche { cle: string; libelle: string; total: number; parFamille: Record<Famille, number> }
/**
 * Les barres du graphique : par jour jusqu'à 30 jours, par semaine pour un trimestre, par mois pour une année.
 * Toutes les tranches de la période figurent, même vides : un jour sans visite se voit.
 */
export function tranches(s: Pick<StatsRobots, 'jours' | 'debut' | 'fin' | 'par_jour'>): Tranche[] {
  const grain = s.jours <= 30 ? 'jour' : s.jours <= 90 ? 'semaine' : 'mois';
  const cle = (j: string) => (grain === 'jour' ? j : grain === 'semaine' ? lundi(j) : j.slice(0, 7));
  const libelle = (c: string) =>
    grain === 'mois' ? jourUtc(`${c}-01`).toLocaleDateString('fr-FR', { month: 'short', year: '2-digit', timeZone: 'UTC' })
      : `${grain === 'semaine' ? 'sem. du ' : ''}${jourUtc(c).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' })}`;
  const vide = (): Record<Famille, number> => ({ ia: 0, moteur: 0, reseau_social: 0, referencement: 0, autre: 0 });
  const table = new Map<string, Tranche>();
  for (let d = jourUtc(s.debut); iso(d) <= s.fin; d.setUTCDate(d.getUTCDate() + 1)) {
    const c = cle(iso(d));
    if (!table.has(c)) table.set(c, { cle: c, libelle: libelle(c), total: 0, parFamille: vide() });
  }
  for (const l of s.par_jour) {
    const t = table.get(cle(l.jour));
    if (!t || !(l.famille in t.parFamille)) continue;
    t.parFamille[l.famille] += l.n; t.total += l.n;
  }
  return [...table.values()];
}

/** « +25 % », « −10 % », « nouveau » (rien avant), ou vide (rien ni avant ni maintenant). */
export function evolution(actuel: number, precedent: number): string {
  if (!precedent) return actuel ? 'nouveau' : '';
  const pct = Math.round(((actuel - precedent) / precedent) * 100);
  return pct === 0 ? 'stable' : `${pct > 0 ? '+' : '−'}${Math.abs(pct)} %`;
}
