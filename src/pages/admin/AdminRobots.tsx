import { useState } from 'react';
import { Alerte } from '../../components/ui';
import { appel, jour } from '../../lib/admin';
import { FAMILLES, PERIODES, USAGES, evolution, tranches, type StatsRobots, type Tranche } from '../../lib/robots';
import { useDonnee } from './CoquilleAdmin';

const nombre = (n: number) => n.toLocaleString('fr-FR');
const part = (n: number, total: number) => (total ? `${Math.round((100 * n) / total)} %` : '—');

/** Qui vient lire le site sans être une personne : moteurs, assistants IA, aperçus de liens. Compté côté serveur. */
export function AdminRobots() {
  const [jours, setJours] = useState<number>(30);
  const { donnee: s, erreur } = useDonnee(() => appel<StatsRobots>('admin_robots', { p_jours: jours }), [jours]);
  const periode = PERIODES.find((p) => p.jours === jours)!;

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-bold">Robots et IA</h1>
        {/* Un seul réglage pour toute la page, au-dessus des graphiques. */}
        <div role="group" aria-label="Période" className="flex gap-1 rounded-xl border border-trait bg-surface p-1">
          {PERIODES.map((p) => (
            <button key={p.jours} type="button" aria-pressed={jours === p.jours} onClick={() => setJours(p.jours)} data-testid={`periode-${p.jours}`}
              className={`min-h-[40px] rounded-lg px-3 text-sm font-semibold ${jours === p.jours ? 'bg-marque text-sur-marque' : 'text-encre hover:bg-creux'}`}>
              {p.libelle}
            </button>
          ))}
        </div>
      </div>
      {erreur && <Alerte>{erreur}</Alerte>}
      {!s && !erreur && <p className="text-discret">Chargement…</p>}
      {s && s.jours === jours && (
        <>
          {!s.depuis && <Alerte ton="info">Aucune visite de robot enregistrée pour l’instant. Le comptage a commencé à la mise en ligne de cette page : les premiers chiffres arrivent en général dans la journée.</Alerte>}
          {s.depuis && s.depuis > s.debut && <p className="text-sm text-discret">Comptage commencé le {jour(s.depuis)} : la période affichée n’est pas encore complète, et la comparaison avec la période précédente n’a pas de sens avant.</p>}

          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-trait bg-trait lg:grid-cols-3 xl:grid-cols-6" data-testid="robots-chiffres">
            <Chiffre libelle="Toutes visites de robots" valeur={s.total} detail={evolution(s.total, s.precedent)} />
            {FAMILLES.map((f) => (
              <Chiffre key={f.id} libelle={f.libelle} couleur={f.couleur} valeur={s.familles[f.id] ?? 0}
                detail={[part(s.familles[f.id] ?? 0, s.total), evolution(s.familles[f.id] ?? 0, s.familles_precedent[f.id] ?? 0)].filter((x) => x && x !== '—').join(' · ')} />
            ))}
          </dl>

          <section className="rounded-2xl border border-trait bg-surface p-4">
            <h2 className="text-lg font-bold">Visites par {s.jours <= 30 ? 'jour' : s.jours <= 90 ? 'semaine' : 'mois'}</h2>
            <p className="text-sm text-discret">{periode.libelle} : du {jour(s.debut)} au {jour(s.fin)}. Une page servie à un robot compte pour une visite.</p>
            <Graphique tranches={tranches(s)} />
          </section>

          <div className="grid gap-5 xl:grid-cols-2">
            <section className="rounded-2xl border border-trait bg-surface p-4" data-testid="robots-usages">
              <h2 className="text-lg font-bold">Ce que viennent faire les IA</h2>
              <p className="text-sm text-discret">{nombre(s.familles.ia ?? 0)} visite{(s.familles.ia ?? 0) > 1 ? 's' : ''} d’assistants IA sur la période.</p>
              <ul className="mt-3 flex flex-col gap-3">
                {(['a_la_demande', 'recherche', 'entrainement', 'autre'] as const).filter((u) => u !== 'autre' || s.usages.autre).map((u) => (
                  <li key={u}>
                    <Jauge libelle={USAGES[u].libelle} valeur={s.usages[u] ?? 0} total={s.familles.ia ?? 0} couleur="var(--serie-1)" />
                    {USAGES[u].aide && <p className="text-sm text-discret">{USAGES[u].aide}</p>}
                  </li>
                ))}
              </ul>
            </section>
            <section className="rounded-2xl border border-trait bg-surface p-4" data-testid="robots-operateurs">
              <h2 className="text-lg font-bold">Quelles IA</h2>
              <p className="text-sm text-discret">Par éditeur, tous usages confondus.</p>
              {s.operateurs_ia.length === 0 ? <p className="mt-3 text-sm text-discret">Aucune sur la période.</p> : (
                <ul className="mt-3 flex flex-col gap-3">
                  {s.operateurs_ia.map((o) => <li key={o.operateur}><Jauge libelle={o.operateur} valeur={o.visites} total={s.familles.ia ?? 0} couleur="var(--serie-1)" /></li>)}
                </ul>
              )}
            </section>
          </div>

          <section className="overflow-hidden rounded-2xl border border-trait bg-surface">
            <h2 className="px-4 pt-4 text-lg font-bold">Détail par robot</h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm" data-testid="robots-table">
                <thead className="text-discret"><tr>
                  <th className="px-4 py-2 font-semibold">Robot</th><th className="px-2 py-2 font-semibold">Éditeur</th><th className="px-2 py-2 font-semibold">Type</th>
                  <th className="px-2 py-2 text-right font-semibold">Visites</th><th className="px-2 py-2 text-right font-semibold">Part</th>
                  <th className="px-2 py-2 text-right font-semibold">Pages lues</th><th className="px-4 py-2 text-right font-semibold">Dernière visite</th>
                </tr></thead>
                <tbody>
                  {s.robots.length === 0 && <tr><td colSpan={7} className="px-4 py-3 text-discret">Aucune visite sur la période.</td></tr>}
                  {s.robots.map((r) => {
                    const f = FAMILLES.find((x) => x.id === r.famille) ?? FAMILLES[4];
                    return (
                      <tr key={r.robot} className="border-t border-trait">
                        <td className="px-4 py-2 font-semibold">{r.robot}</td>
                        <td className="px-2 py-2">{r.operateur}</td>
                        <td className="px-2 py-2"><span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: f.couleur }} />{f.court}{r.usage ? ` · ${USAGES[r.usage]?.court ?? r.usage}` : ''}</span></td>
                        <td className="px-2 py-2 text-right tabular-nums">{nombre(r.visites)}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{part(r.visites, s.total)}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{nombre(r.pages)}</td>
                        <td className="px-4 py-2 text-right tabular-nums">{jour(r.dernier)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <div className="grid gap-5 xl:grid-cols-2">
            <Pages titre="Pages les plus lues par les IA" lignes={s.pages_ia} />
            <Pages titre="Pages les plus lues, tous robots" lignes={s.pages} />
          </div>
          <p className="text-sm text-discret">
            Un robot se reconnaît à la signature qu’il annonce : un visiteur peut en usurper une, et un robot discret peut ne pas en annoncer. Ces chiffres sont donc un ordre de grandeur fiable, pas un comptage certifié.
            Aucune adresse IP n’est conservée : seulement un compteur par jour, par robot et par page.
          </p>
        </>
      )}
    </>
  );
}

function Chiffre({ libelle, valeur, detail, couleur }: { libelle: string; valeur: number; detail?: string; couleur?: string }) {
  return (
    <div className="bg-surface p-4">
      <dt className="flex items-center gap-1.5 text-sm text-discret">{couleur && <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: couleur }} />}{libelle}</dt>
      <dd className="font-titre text-3xl font-bold tabular-nums">{nombre(valeur)}</dd>
      {detail && <dd className="text-sm text-discret">{detail}</dd>}
    </div>
  );
}

/** Une barre horizontale : libellé et valeur en clair, la couleur ne porte que la longueur. */
function Jauge({ libelle, valeur, total, couleur }: { libelle: string; valeur: number; total: number; couleur: string }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-sm"><span className="font-semibold">{libelle}</span><span className="tabular-nums">{nombre(valeur)} · {part(valeur, total)}</span></div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-creux"><div className="h-full rounded-full" style={{ width: `${total ? Math.max((100 * valeur) / total, valeur ? 1.5 : 0) : 0}%`, background: couleur }} /></div>
    </div>
  );
}

function Pages({ titre, lignes }: { titre: string; lignes: StatsRobots['pages'] }) {
  return (
    <section className="rounded-2xl border border-trait bg-surface p-4">
      <h2 className="text-lg font-bold">{titre}</h2>
      {lignes.length === 0 ? <p className="mt-2 text-sm text-discret">Aucune sur la période.</p> : (
        <ol className="mt-2 flex flex-col text-sm">
          {lignes.map((p) => (
            <li key={p.chemin} className="flex items-baseline justify-between gap-3 border-t border-trait py-1.5 first:border-t-0">
              <span className="min-w-0 truncate" title={p.chemin}>{p.chemin}</span>
              <span className="whitespace-nowrap tabular-nums text-discret"><span className="font-semibold text-encre">{nombre(p.visites)}</span> · {p.robots} robot{p.robots > 1 ? 's' : ''}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** Barres empilées par famille. Le détail d'une barre s'affiche au survol, au toucher ou au clavier. */
function Graphique({ tranches: t }: { tranches: Tranche[] }) {
  const [vue, setVue] = useState<number | null>(null);
  const max = Math.max(1, ...t.map((x) => x.total));
  // Graduations rondes : 0, la moitié, le maximum.
  const haut = max <= 4 ? 4 : Math.ceil(max / 10 ** Math.floor(Math.log10(max))) * 10 ** Math.floor(Math.log10(max));
  const active = vue !== null ? t[vue] : null;
  const pas = Math.max(1, Math.ceil(t.length / 8));
  return (
    <div className="mt-3" data-testid="robots-graphique">
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {FAMILLES.map((f) => <li key={f.id} className="flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm" style={{ background: f.couleur }} />{f.court}</li>)}
      </ul>
      <p className="mt-2 min-h-[2.5rem] text-sm" aria-live="polite" data-testid="robots-detail">
        {active
          ? <><span className="font-semibold">{active.libelle}</span> : {nombre(active.total)} visite{active.total > 1 ? 's' : ''}{active.total > 0 && <> — {FAMILLES.filter((f) => active.parFamille[f.id]).map((f) => `${f.court} ${nombre(active.parFamille[f.id])}`).join(' · ')}</>}</>
          : <span className="text-discret">Survolez ou touchez une barre pour son détail.</span>}
      </p>
      <div className="flex gap-2">
        <div className="flex h-44 flex-col justify-between text-right text-xs tabular-nums text-discret" aria-hidden="true"><span>{nombre(haut)}</span><span>{nombre(haut / 2)}</span><span>0</span></div>
        <div className="relative min-w-0 flex-1">
          <div className="pointer-events-none absolute inset-0 flex flex-col justify-between" aria-hidden="true"><span className="border-t border-trait" /><span className="border-t border-dashed border-trait" /><span className="border-t border-trait" /></div>
          <div className="relative flex h-44 items-end gap-[2px]" onMouseLeave={() => setVue(null)}>
            {t.map((x, i) => (
              <button key={x.cle} type="button" onMouseEnter={() => setVue(i)} onFocus={() => setVue(i)} onClick={() => setVue(i)}
                aria-label={`${x.libelle} : ${x.total} visite${x.total > 1 ? 's' : ''}`}
                className={`flex h-full min-w-0 flex-1 flex-col justify-end rounded-t outline-none ${vue === i ? 'bg-creux' : ''}`}>
                <span className="flex w-full flex-col-reverse gap-[2px] overflow-hidden rounded-t-[4px]" style={{ height: `${(100 * x.total) / haut}%` }}>
                  {FAMILLES.filter((f) => x.parFamille[f.id]).map((f) => <span key={f.id} style={{ background: f.couleur, flexGrow: x.parFamille[f.id], flexBasis: 0, minHeight: 2 }} />)}
                </span>
              </button>
            ))}
          </div>
          <div className="mt-1 flex gap-[2px] text-xs text-discret" aria-hidden="true">
            {t.map((x, i) => <span key={x.cle} className="min-w-0 flex-1 overflow-visible whitespace-nowrap text-center">{i % pas === 0 ? <span className="inline-block">{x.libelle.replace('sem. du ', '')}</span> : ''}</span>)}
          </div>
        </div>
      </div>
    </div>
  );
}
