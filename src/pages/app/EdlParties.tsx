import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Alerte, Bouton, Carte, Champ, Liste } from '../../components/ui';
import { chargerEdl, type Partie, type RolePartie, type TypeEdl } from '../../lib/edl';
import { local } from '../../lib/local';
import { carteProValide, ecrireCartePro, emailValide, siretValide, telephoneValide } from '../../lib/validation';

const ROLES: Record<RolePartie, string> = {
  bailleur: 'Bailleur',
  locataire: 'Locataire',
  mandataire_bailleur: 'Mandataire du bailleur',
  mandataire_locataire: 'Mandataire du locataire',
};
const nomComplet = (p: Pick<Partie, 'prenom' | 'nom'>) => [p.prenom, p.nom].filter(Boolean).join(' ');

/** Identité des parties et de leurs mandataires : mention obligatoire de l'état des lieux. */
export function EdlParties() {
  const { id } = useParams();
  const [parties, setParties] = useState<Partie[]>([]);
  const [type, setType] = useState<TypeEdl>('entrant');
  const [verrouille, setVerrouille] = useState(false);
  const [charge, setCharge] = useState(false);

  const charger = useCallback(async () => {
    const fiche = await chargerEdl(id!, () => void charger());
    setParties(await local.lister<Partie>('edl_parties', 'edl_id', id!));
    if (fiche) {
      setType(fiche.edl.type);
      setVerrouille(fiche.edl.statut !== 'brouillon');
    }
    setCharge(true);
  }, [id]);
  useEffect(() => { void charger(); }, [charger]);

  async function ajouter(role: RolePartie) {
    const represente = role === 'mandataire_bailleur' ? parties.find((p) => p.role === 'bailleur') : role === 'mandataire_locataire' ? parties.find((p) => p.role === 'locataire') : undefined;
    await local.inserer('edl_parties', {
      id: crypto.randomUUID(), edl_id: id!, role, prenom: '', nom: '', represente_id: represente?.id ?? null, doit_signer: true, personne_morale: false,
      ordre: parties.length ? Math.max(...parties.map((p) => p.ordre)) + 1 : 0,
    }, ROLES[role]);
    // Une partie représentée ne signe pas : c'est son mandataire qui signe pour elle.
    if (represente) await local.modifier('edl_parties', represente.id, { doit_signer: false }, ROLES[represente.role]);
    await charger();
  }

  if (!charge) return <p className="text-center text-discret">Chargement…</p>;
  const aBailleur = parties.some((p) => p.role === 'bailleur');
  const aLocataire = parties.some((p) => p.role === 'locataire');
  const courriels = (role: string) => parties.filter((p) => p.role === role).map((p) => p.email?.trim().toLowerCase()).filter(Boolean);
  const memeCourriel = courriels('bailleur').some((e) => courriels('locataire').includes(e));

  return (
    <>
      <Link to={`/app/edl/${id}`} className="text-sm font-semibold text-marque">← Retour à l’état des lieux</Link>
      <h1 className="text-2xl font-bold">Parties</h1>
      {parties.some((p) => p.role === 'bailleur' && !p.nom.trim()) && parties.some((p) => p.role === 'mandataire_bailleur') && (
        <Alerte ton="info">Vous intervenez comme mandataire : renseignez le bailleur, c’est-à-dire le propriétaire du logement. Son nom et son adresse sont des mentions obligatoires.</Alerte>
      )}
      <p className="text-sm text-discret">L’état des lieux est contradictoire : il est établi en présence du bailleur et du locataire, ou de leurs mandataires. Chaque champ s’enregistre quand vous le quittez.</p>
      {memeCourriel && <Alerte ton="info">Le bailleur et le locataire ont la même adresse e-mail. Chacun doit recevoir son exemplaire à sa propre adresse : vérifiez-les.</Alerte>}
      {verrouille && <Alerte ton="info">Document généré : cet état des lieux ne se modifie plus. Tant que personne n’a signé, vous pouvez le rouvrir depuis « Aperçu et document ».</Alerte>}

      {parties.map((p) => (
        <FichePartie key={p.id} partie={p} parties={parties} sortie={type === 'sortant'} verrouille={verrouille} recharger={charger} />
      ))}

      {!verrouille && (
        <div className="flex flex-col gap-2">
          <Bouton variante="contour" onClick={() => ajouter('locataire')}>Ajouter un locataire</Bouton>
          {!aBailleur && <Bouton variante="contour" onClick={() => ajouter('bailleur')}>Ajouter le bailleur</Bouton>}
          {aBailleur && <Bouton variante="contour" onClick={() => ajouter('mandataire_bailleur')}>Ajouter un mandataire du bailleur</Bouton>}
          {aLocataire && <Bouton variante="contour" onClick={() => ajouter('mandataire_locataire')}>Ajouter un mandataire du locataire</Bouton>}
        </div>
      )}
    </>
  );
}

/** Ce qu'un champ refuse, ou null : la même règle sert à l'affichage et à l'enregistrement. */
export function erreurChamp(champ: string, valeur: string, o: { physique: boolean; exigePrenom: boolean; cci?: string } = { physique: true, exigePrenom: false }): string | null {
  const v = valeur.trim();
  switch (champ) {
    case 'nom': return v ? null : 'Indiquez le nom, ou la dénomination de la société.';
    case 'prenom': return !v && o.physique && o.exigePrenom ? 'Indiquez le prénom, ou cochez « Société ».' : null;
    case 'email': return v && !emailValide(v) ? 'Cette adresse e-mail n’est pas valide.' : null;
    case 'telephone': return v && !telephoneValide(v) ? 'Numéro non reconnu : 06 12 34 56 78, ou +33 6 12 34 56 78 depuis l’étranger.' : null;
    case 'siret': return v && !siretValide(v) ? 'Ce SIRET n’est pas valide : 14 chiffres, dont le dernier est une clé de contrôle.' : null;
    case 'carte': return v && !carteProValide(v) ? 'Le numéro s’écrit CPI suivi de 17 chiffres, par exemple CPI 3402 2018 000 030 123.' : null;
    default: return null;
  }
}

/**
 * Une partie. Chaque champ s'enregistre seul en le quittant, comme partout ailleurs dans l'application :
 * il n'y a pas de bouton « Enregistrer », donc rien à perdre en changeant de page. Un champ refusé garde son
 * message et sa dernière valeur enregistrée ; les autres ne l'attendent pas.
 */
function FichePartie({ partie: p, parties, sortie, verrouille, recharger }: { partie: Partie; parties: Partie[]; sortie: boolean; verrouille: boolean; recharger: () => Promise<void> }) {
  const [v, setV] = useState({
    prenom: p.prenom, nom: p.nom, email: p.email ?? '', telephone: p.telephone ?? '', adresse: p.adresse ?? '', nouvelle_adresse: p.nouvelle_adresse ?? '',
    siret: p.siret ?? '', carte: p.carte_pro_numero ?? '', cci: p.carte_pro_cci ?? '',
  });
  const [morale, setMorale] = useState(p.personne_morale === true);
  const [erreurs, setErreurs] = useState<Record<string, string | null>>({});
  const [enregistre, setEnregistre] = useState(false);
  const mandataire = p.role === 'mandataire_bailleur' || p.role === 'mandataire_locataire';
  const representables = parties.filter((x) => x.role === (p.role === 'mandataire_bailleur' ? 'bailleur' : 'locataire'));
  const k = p.id;
  /** Le mandataire de cette partie, si elle est représentée. */
  const parParQui = parties.find((x) => x.represente_id === p.id);
  const exigePrenom = p.role === 'bailleur' || p.role === 'locataire';

  /** Écrit des colonnes de cette partie, sans toucher aux autres. */
  const ecrire = async (colonnes: Record<string, unknown>) => {
    await local.modifier('edl_parties', p.id, colonnes, ROLES[p.role]);
    setEnregistre(true);
    await recharger();
  };
  const saisir = (champ: keyof typeof v, valeur: string) => { setV((x) => ({ ...x, [champ]: valeur })); setEnregistre(false); };
  /** En quittant un champ : il est contrôlé, puis enregistré s'il est valable. */
  const quitter = async (champ: keyof typeof v) => {
    const valeur = v[champ].trim();
    const erreur = erreurChamp(champ, valeur, { physique: !morale, exigePrenom });
    setErreurs((e) => ({ ...e, [champ]: erreur }));
    // Un prénom vide s'enregistre quand même (on ne garde pas un ancien prénom à la place) ; les autres refus n'écrivent rien.
    if (erreur && champ !== 'prenom') return;
    const colonnes: Record<string, unknown> =
      champ === 'prenom' || champ === 'nom' ? { [champ]: valeur }
      : champ === 'siret' ? { siret: valeur.replace(/\s/g, '') || null }
      : champ === 'carte' ? { carte_pro_numero: valeur ? ecrireCartePro(valeur) : null }
      : champ === 'cci' ? { carte_pro_cci: valeur || null }
      : { [champ]: valeur || null };
    // Rien à écrire si la valeur n'a pas changé.
    const actuelle = champ === 'carte' ? p.carte_pro_numero : champ === 'cci' ? p.carte_pro_cci : (p as unknown as Record<string, unknown>)[champ];
    if ((Object.values(colonnes)[0] ?? '') === (actuelle ?? '')) return;
    await ecrire(colonnes);
  };
  const champ = (c: keyof typeof v, libelle: string, plus: Record<string, unknown> = {}) => (
    <Champ id={`${c}-${k}`} libelle={libelle} value={v[c]} onChange={(e) => saisir(c, e.target.value)} onBlur={() => void quitter(c)} erreur={erreurs[c] ?? undefined} {...plus} />
  );
  async function changerMandant(nouveau: string) {
    // Le mandataire change de mandant : l'ancien signe de nouveau lui-même, le nouveau ne signe plus.
    if (p.represente_id && !parties.some((x) => x.id !== p.id && x.represente_id === p.represente_id)) await local.modifier('edl_parties', p.represente_id, { doit_signer: true }, 'Partie');
    if (nouveau) await local.modifier('edl_parties', nouveau, { doit_signer: false }, 'Partie');
    await ecrire({ represente_id: nouveau });
  }

  return (
    <Carte>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-lg font-bold">{ROLES[p.role]}{p.nom ? ` · ${nomComplet(p)}` : ''}</h2>
        {enregistre && <span className="text-sm font-semibold text-neuf" data-testid="partie-enregistree">Enregistré</span>}
      </div>
      <fieldset disabled={verrouille} className="flex flex-col gap-3">
        {mandataire && (
          <Liste id={`rep-${k}`} libelle="Représente" value={p.represente_id ?? ''} onChange={(e) => void changerMandant(e.target.value)}>
            {representables.map((x) => <option key={x.id} value={x.id}>{nomComplet(x) || ROLES[x.role]}</option>)}
          </Liste>
        )}
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" checked={morale} className="mt-0.5 h-5 w-5 shrink-0 accent-[rgb(var(--marque))]"
            onChange={async (e) => { setMorale(e.target.checked); setErreurs((x) => ({ ...x, prenom: erreurChamp('prenom', v.prenom, { physique: !e.target.checked, exigePrenom }) })); await ecrire({ personne_morale: e.target.checked }); }} />
          <span>Société (SCI, agence, autre personne morale) : pas de prénom.</span>
        </label>
        <div className="grid grid-cols-2 gap-3">
          {!morale && champ('prenom', 'Prénom')}
          <div className={morale ? 'col-span-2' : ''}>{champ('nom', morale ? 'Dénomination' : 'Nom')}</div>
        </div>
        {champ('email', 'E-mail', { type: 'email', inputMode: 'email', aide: 'Pour recevoir le PDF signé.' })}
        {champ('telephone', 'Téléphone', { type: 'tel', inputMode: 'tel' })}
        {p.role !== 'locataire' && champ('adresse', p.role === 'bailleur' ? 'Adresse (domicile ou siège)' : 'Adresse')}
        {mandataire && (
          <div className="flex flex-col gap-3 rounded-xl bg-creux p-3" data-testid="mentions-pro">
            <p className="text-sm">Mandataire professionnel (agence, administrateur de biens) : ces mentions figurent sur le document. Laissez vide pour un proche qui représente la partie.</p>
            {champ('siret', 'SIRET', { inputMode: 'numeric', placeholder: '14 chiffres' })}
            {champ('carte', 'Carte professionnelle n°', { placeholder: 'CPI 3402 2018 000 030 123', autoCapitalize: 'characters' })}
            {champ('cci', 'Délivrée par la CCI de', { placeholder: 'Hérault' })}
            {v.carte.trim() && !v.cci.trim() && <p className="text-sm font-semibold text-usage">Indiquez la CCI qui a délivré la carte professionnelle.</p>}
          </div>
        )}
        {p.role === 'locataire' && sortie && champ('nouvelle_adresse', 'Nouvelle adresse du locataire', { aide: 'Mention obligatoire de l’état des lieux de sortie.' })}
        {parParQui ? (
          <p className="rounded-xl bg-creux px-3 py-2 text-sm" data-testid="represente">Représenté(e) par <span className="font-semibold">{nomComplet(parParQui) || ROLES[parParQui.role]}</span> : c’est son mandataire qui signe, pas {p.role === 'bailleur' ? 'le bailleur' : 'le locataire'}.</p>
        ) : (
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" checked={p.doit_signer} onChange={(e) => void ecrire({ doit_signer: e.target.checked })} className="mt-0.5 h-5 w-5 shrink-0 accent-[rgb(var(--marque))]" />
            <span>Présent le jour de l’état des lieux : sa signature sera demandée.</span>
          </label>
        )}
        {!verrouille && (
          <Bouton variante="contour" className="!border-hs !text-hs sm:!w-auto sm:self-start sm:px-6" onClick={async () => {
            // Sans mandataire, la partie qu'il représentait signe de nouveau elle-même.
            if (p.represente_id && !parties.some((x) => x.id !== p.id && x.represente_id === p.represente_id)) await local.modifier('edl_parties', p.represente_id, { doit_signer: true }, 'Partie');
            await local.supprimer('edl_parties', p.id, ROLES[p.role]); await recharger(); }}>Retirer</Bouton>
        )}
      </fieldset>
    </Carte>
  );
}
