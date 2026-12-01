import { useEffect, useState, type FormEvent } from 'react';
import { comptesTitulaire, delier, lireLiaison, normaliserCode, relier, type CompteTitulaire, type Liaison, type ResultatLiaison } from '../lib/quittancio';
import { Alerte, Bouton, Carte, Champ, Liste } from './ui';

/** « Relier à Quittancio » : réservé au titulaire du compte (voir Compte.tsx). */
export function Quittancio({ organisationId }: { organisationId: string }) {
  const [liaison, setLiaison] = useState<Liaison | null | undefined>(undefined);
  const [code, setCode] = useState('');
  const [occupe, setOccupe] = useState(false);
  const [confirmer, setConfirmer] = useState(false);
  const [retour, setRetour] = useState<ResultatLiaison | null>(null);
  // Tant que la base n'a pas reçu la mise à jour de la liaison (table absente), la carte n'apparaît pas : le module est inerte.
  const [indisponible, setIndisponible] = useState(false);

  // Titulaire de plusieurs comptes : il choisit lequel relier. Avec un seul compte, rien ne change.
  const [comptes, setComptes] = useState<CompteTitulaire[]>([]);
  const [choisi, setChoisi] = useState(organisationId);
  const plusieurs = comptes.length > 1;

  const charger = async (compte = choisi) => {
    try { setLiaison(await lireLiaison(compte)); } catch { setLiaison(null); setIndisponible(true); }
    const liste = await comptesTitulaire();
    if (liste) setComptes(liste);
  };
  useEffect(() => { setChoisi(organisationId); void charger(organisationId); }, [organisationId]); // eslint-disable-line react-hooks/exhaustive-deps
  function changer(compte: string) {
    setChoisi(compte); setRetour(null); setConfirmer(false); setCode(''); setLiaison(undefined);
    void charger(compte);
  }

  async function envoyer(e: FormEvent) {
    e.preventDefault();
    if (!normaliserCode(code)) return setRetour({ ton: 'erreur', texte: 'Le code se compose de dix caractères, par exemple K3M9Z-BXD4T.' });
    setOccupe(true); setRetour(null);
    const r = await relier(code, plusieurs ? choisi : undefined);
    setOccupe(false); setRetour(r);
    if (r.ton === 'succes') { setCode(''); await charger(); }
  }
  async function retirer() {
    setOccupe(true);
    const r = await delier(plusieurs ? choisi : undefined);
    setOccupe(false); setConfirmer(false); setRetour(r);
    await charger();
  }

  if (indisponible) return null;
  return (
    <Carte>
      <h2 className="text-lg font-bold">Quittancio</h2>
      <p className="max-w-[65ch] text-sm text-discret">Quittancio est le logiciel de gestion locative (quittances, loyers). Une fois relié, chaque état des lieux signé y est déposé tout seul, dans les documents de la bonne location. Seuls l’adresse du logement, le nom des locataires et le PDF signé sont transmis.</p>
      {plusieurs && (
        <Liste id="quittancio-compte" libelle="Compte à relier" value={choisi} onChange={(e) => changer(e.target.value)} data-testid="quittancio-compte">
          {comptes.map((c) => <option key={c.organisation_id} value={c.organisation_id}>{c.nom}{c.relie_a ? ` · relié à ${c.relie_a}` : ''}</option>)}
        </Liste>
      )}
      {plusieurs && <p className="-mt-2 text-sm text-discret">Vous êtes titulaire de plusieurs comptes Constatio. Chacun se relie séparément, avec son propre code.</p>}
      {retour && <Alerte ton={retour.ton}>{retour.texte}</Alerte>}
      {liaison === undefined ? <p className="text-discret">Chargement…</p> : liaison ? (
        <div className="flex flex-col gap-3" data-testid="quittancio-relie">
          <p className="font-semibold">Relié à {liaison.nom_compte}</p>
          <p className="text-sm text-discret">Depuis le {new Date(liaison.relie_le).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}. Les états des lieux signés à partir de cette date partent vers Quittancio.</p>
          {confirmer ? (
            <div className="flex flex-col gap-2 rounded-lg bg-creux p-3">
              <p className="text-sm">Délier arrête les envois. Ce que Quittancio a déjà reçu y reste.</p>
              <div className="flex flex-wrap gap-3">
                <Bouton occupe={occupe} onClick={() => void retirer()} className="!w-auto px-5">Oui, délier</Bouton>
                <Bouton variante="contour" onClick={() => setConfirmer(false)} className="!w-auto px-5">Annuler</Bouton>
              </div>
            </div>
          ) : <Bouton variante="contour" className="sm:!w-auto sm:self-start sm:px-6" onClick={() => setConfirmer(true)}>Délier</Bouton>}
        </div>
      ) : (
        <form onSubmit={envoyer} className="flex flex-col gap-3" noValidate>
          <Champ id="quittancio-code" libelle="Code donné par Quittancio" value={code} onChange={(e) => setCode(e.target.value)} placeholder="K3M9Z-BXD4T" autoComplete="off" autoCapitalize="characters" spellCheck={false}
            aide="Dans Quittancio, ouvrez Paramètres puis « Signabail et Constatio » et demandez un code. Il est valable 15 minutes et ne sert qu’une fois." />
          <Bouton type="submit" occupe={occupe} disabled={!code.trim()} className="sm:!w-auto sm:self-start sm:px-6">Relier à Quittancio</Bouton>
        </form>
      )}
    </Carte>
  );
}
