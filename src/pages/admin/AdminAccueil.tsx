import { Link } from 'react-router-dom';
import { Alerte } from '../../components/ui';
import { appel, euros, instant, jour } from '../../lib/admin';
import { useDonnee } from './CoquilleAdmin';

interface Tableau {
  mode_test: boolean; comptes: number; comptes_7j: number; comptes_test: number; edl: Record<string, number>; edl_30j: number;
  credits_en_circulation: number; credits_consommes_30j: number; credits_offerts_signabail: number; abonnements_actifs: number;
  reservations_a_traiter: number; signabail_en_attente: number; signabail_en_erreur: number; comptes_lies_signabail: number;
}

interface Ventes {
  ca: { total: number; ventes: number; mois: number; mois_precedent: number; trente_jours: number; ventes_30j: number; essai: number; ventes_essai: number };
  par_offre: { libelle: string; ventes: number; montant_cents: number }[];
  paniers: { id: string; compte: string; offre: string; montant_cents: number; essai: boolean; depuis: string }[];
  paniers_abandonnes_30j: { nombre: number; montant_cents: number };
  paniers_depuis: string | null;
  signabail: { offerts: number; utilises: number; restants: number; expires: number; offerts_30j: number; comptes: number; edl: Record<string, number> };
}
const s = (n: number) => (n > 1 ? 's' : '');

function Chiffre({ libelle, valeur, detail }: { libelle: string; valeur: number | string; detail?: string }) {
  return (
    <div className="bg-surface p-4">
      <dt className="text-sm text-discret">{libelle}</dt>
      <dd className="font-titre text-3xl font-bold tabular-nums">{valeur}</dd>
      {detail && <dd className="text-sm text-discret">{detail}</dd>}
    </div>
  );
}

export function AdminAccueil() {
  const { donnee: t, erreur } = useDonnee(() => appel<Tableau>('admin_tableau_de_bord'));
  if (erreur) return <Alerte>{erreur}</Alerte>;
  if (!t) return <p className="text-discret">Chargement…</p>;
  const edl = (statut: string) => t.edl[statut] ?? 0;
  return (
    <>
      <h1 className="text-2xl font-bold">Tableau de bord</h1>
      {t.mode_test
        ? <Alerte ton="info">Mode test actif : aucun e-mail, aucune signature ni aucun paiement réels.</Alerte>
        : <Alerte ton="succes">Le service est en production : e-mails, signatures et paiements sont réels.</Alerte>}
      {(t.signabail_en_erreur > 0 || t.reservations_a_traiter > 0) && (
        <Alerte>
          {t.signabail_en_erreur > 0 && <span>{t.signabail_en_erreur} message{t.signabail_en_erreur > 1 ? 's' : ''} Signabail en erreur. <Link to="/admin/signabail" className="font-semibold underline">Voir</Link> </span>}
          {t.reservations_a_traiter > 0 && <span>{t.reservations_a_traiter} prestation{t.reservations_a_traiter > 1 ? 's' : ''} sur place à traiter.</span>}
        </Alerte>
      )}
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-trait bg-trait lg:grid-cols-4" data-testid="chiffres">
        <Chiffre libelle="Comptes" valeur={t.comptes} detail={`+${t.comptes_7j} sur 7 jours · ${t.comptes_test} de test`} />
        <Chiffre libelle="États des lieux" valeur={edl('brouillon') + edl('termine') + edl('signe')} detail={`${t.edl_30j} créés sur 30 jours`} />
        <Chiffre libelle="Signés" valeur={edl('signe')} detail={`${edl('termine')} terminés · ${edl('brouillon')} brouillons`} />
        <Chiffre libelle="Abonnements actifs" valeur={t.abonnements_actifs} />
        <Chiffre libelle="Crédits en circulation" valeur={t.credits_en_circulation} detail="non consommés, non expirés" />
        <Chiffre libelle="Crédits consommés" valeur={t.credits_consommes_30j} detail="sur 30 jours" />
        <Chiffre libelle="Offerts par Signabail" valeur={t.credits_offerts_signabail} detail={`${t.comptes_lies_signabail} compte${t.comptes_lies_signabail > 1 ? 's' : ''} relié${t.comptes_lies_signabail > 1 ? 's' : ''}`} />
        <Chiffre libelle="Messages Signabail en attente" valeur={t.signabail_en_attente} detail="client pas encore inscrit" />
      </dl>
      <p className="text-sm text-discret">Les comptes de test ne sont pas comptés dans « Comptes ».</p>
      <Ventes />
    </>
  );
}

/** Chiffre d'affaires, paniers en cours et états des lieux offerts avec un bail Signabail. */
function Ventes() {
  const { donnee: v, erreur } = useDonnee(() => appel<Ventes>('admin_ventes'));
  if (erreur) return <Alerte>{erreur}</Alerte>;
  if (!v) return null;
  const sig = v.signabail;
  const edlSignabail = (sig.edl.brouillon ?? 0) + (sig.edl.termine ?? 0) + (sig.edl.signe ?? 0);
  return (
    <>
      <h2 className="mt-2 text-xl font-bold">Chiffre d’affaires</h2>
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-trait bg-trait lg:grid-cols-4" data-testid="chiffre-affaires">
        <Montant libelle="Ce mois-ci" valeur={v.ca.mois} detail={`mois précédent : ${euros(v.ca.mois_precedent)}`} />
        <Montant libelle="30 derniers jours" valeur={v.ca.trente_jours} detail={`${v.ca.ventes_30j} vente${s(v.ca.ventes_30j)}`} />
        <Montant libelle="Depuis l’ouverture" valeur={v.ca.total} detail={`${v.ca.ventes} vente${s(v.ca.ventes)}`} />
        <Montant libelle="Paniers abandonnés" valeur={v.paniers_abandonnes_30j.montant_cents} detail={`${v.paniers_abandonnes_30j.nombre} sur 30 jours`} />
      </dl>
      {v.par_offre.length > 0 && (
        <ul className="flex flex-col rounded-2xl border border-trait bg-surface px-4 py-2 text-sm" data-testid="ca-par-offre">
          {v.par_offre.map((o) => (
            <li key={o.libelle} className="flex items-baseline justify-between gap-3 border-t border-trait py-1.5 first:border-t-0">
              <span>{o.libelle}</span><span className="whitespace-nowrap tabular-nums text-discret">{o.ventes} vente{s(o.ventes)} · <span className="font-semibold text-encre">{euros(o.montant_cents)}</span></span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm text-discret">
        Montants TTC encaissés, tels que Stripe les a confirmés ; les remboursements ne sont pas déduits.
        {v.ca.ventes_essai > 0 && ` Hors essais : ${v.ca.ventes_essai} paiement${s(v.ca.ventes_essai)} d’essai (${euros(v.ca.essai)}) ne ${v.ca.ventes_essai > 1 ? 'sont' : 'est'} pas compté${s(v.ca.ventes_essai)}.`}
      </p>

      <h2 className="mt-2 text-xl font-bold">Paniers en cours</h2>
      {v.paniers.length === 0 ? (
        <p className="rounded-2xl border border-trait bg-surface px-4 py-3 text-sm text-discret" data-testid="paniers">Aucun client n’est en train de payer.</p>
      ) : (
        <ul className="flex flex-col rounded-2xl border border-trait bg-surface px-4 py-2 text-sm" data-testid="paniers">
          {v.paniers.map((p) => (
            <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-trait py-2 first:border-t-0">
              <span className="min-w-0"><span className="font-semibold">{p.compte}</span> · {p.offre}{p.essai && <span className="ml-2 rounded-full border border-current px-2 text-xs font-semibold text-usage">essai</span>}</span>
              <span className="whitespace-nowrap tabular-nums text-discret">ouvert le {instant(p.depuis)} · <span className="font-semibold text-encre">{euros(p.montant_cents)}</span></span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm text-discret">
        Un panier est une page de paiement ouverte et pas encore réglée. Sans paiement sous 24 heures, il passe dans les paniers abandonnés.
        {v.paniers_depuis ? ` Suivi depuis le ${jour(v.paniers_depuis)}.` : ' Le suivi commence maintenant : les commandes antérieures n’étaient pas enregistrées.'}
      </p>

      <h2 className="mt-2 text-xl font-bold">États des lieux offerts avec Signabail</h2>
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-trait bg-trait lg:grid-cols-4" data-testid="offerts-signabail">
        <Chiffre libelle="Offerts" valeur={sig.offerts} detail={`${sig.offerts_30j} sur 30 jours · ${sig.comptes} compte${s(sig.comptes)}`} />
        <Chiffre libelle="Utilisés" valeur={sig.utilises} detail="document généré" />
        <Chiffre libelle="Restant à utiliser" valeur={sig.restants} detail={sig.expires > 0 ? `${sig.expires} expiré${s(sig.expires)}` : 'valables 24 mois'} />
        <Chiffre libelle="États des lieux nés d’un bail" valeur={edlSignabail} detail={`${sig.edl.signe ?? 0} signé${s(sig.edl.signe ?? 0)} · ${sig.edl.termine ?? 0} terminé${s(sig.edl.termine ?? 0)} · ${sig.edl.brouillon ?? 0} brouillon${s(sig.edl.brouillon ?? 0)}`} />
      </dl>
    </>
  );
}

function Montant({ libelle, valeur, detail }: { libelle: string; valeur: number; detail?: string }) {
  return (
    <div className="bg-surface p-4">
      <dt className="text-sm text-discret">{libelle}</dt>
      <dd className="font-titre text-3xl font-bold tabular-nums">{euros(valeur)}</dd>
      {detail && <dd className="text-sm text-discret">{detail}</dd>}
    </div>
  );
}
