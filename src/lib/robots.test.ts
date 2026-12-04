import { describe, expect, it } from 'vitest';
import { evolution, lundi, tranches } from './robots';

describe('statistiques des robots', () => {
  it('donne une barre par jour jusqu’à 30 jours, jours vides compris', () => {
    const t = tranches({ jours: 7, debut: '2026-11-28', fin: '2026-12-04', par_jour: [{ jour: '2026-12-01', famille: 'ia', n: 3 }, { jour: '2026-12-01', famille: 'moteur', n: 2 }, { jour: '2026-12-04', famille: 'ia', n: 1 }] });
    expect(t).toHaveLength(7);
    expect(t.map((x) => x.total)).toEqual([0, 0, 0, 5, 0, 0, 1]);
    expect(t[3].parFamille).toMatchObject({ ia: 3, moteur: 2, autre: 0 });
  });
  it('regroupe par semaine sur un trimestre et par mois sur une année', () => {
    expect(lundi('2026-12-04')).toBe('2026-11-30');
    const sem = tranches({ jours: 90, debut: '2026-09-06', fin: '2026-12-04', par_jour: [{ jour: '2026-11-30', famille: 'ia', n: 2 }, { jour: '2026-12-04', famille: 'ia', n: 5 }] });
    expect(sem.length).toBeGreaterThanOrEqual(13);
    expect(sem.at(-1)).toMatchObject({ cle: '2026-11-30', total: 7 });
    const mois = tranches({ jours: 365, debut: '2025-12-05', fin: '2026-12-04', par_jour: [{ jour: '2026-11-02', famille: 'moteur', n: 4 }, { jour: '2026-11-30', famille: 'ia', n: 1 }] });
    expect(mois).toHaveLength(13);
    expect(mois.at(-2)).toMatchObject({ cle: '2026-11', total: 5 });
  });
  it('dit l’évolution par rapport à la période précédente', () => {
    expect(evolution(125, 100)).toBe('+25 %');
    expect(evolution(90, 100)).toBe('−10 %');
    expect(evolution(100, 100)).toBe('stable');
    expect(evolution(4, 0)).toBe('nouveau');
    expect(evolution(0, 0)).toBe('');
  });
});
