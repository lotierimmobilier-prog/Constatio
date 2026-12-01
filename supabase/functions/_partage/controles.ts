// Contrôles en direct : ce qui manque pour que l'état des lieux soit complet au
// sens du décret n° 2016-382 du 30 mars 2016 (art. 2) et, pour un meublé, du
// décret n° 2015-981 du 31 juillet 2015 (art. 2). Fonction pure : elle ne lit
// rien, elle juge ce qu'on lui donne, et chaque alerte dit où aller corriger.
// Fichier sans dépendance : il sert tel quel dans l'application et dans la fonction serveur qui
// génère le document définitif (le serveur refait les contrôles, il ne croit pas le navigateur).
export type Etat = 'neuf' | 'bon' | 'usage' | 'mauvais' | 'hors_service' | 'sans_objet';

export type TypeCompteur = 'electricite' | 'gaz' | 'eau_froide' | 'eau_chaude' | 'chauffage';
export const COMPTEURS: { type: TypeCompteur; libelle: string; unite: string }[] = [
  { type: 'electricite', libelle: 'Électricité', unite: 'kWh' },
  { type: 'eau_froide', libelle: 'Eau froide', unite: 'm³' },
  { type: 'eau_chaude', libelle: 'Eau chaude', unite: 'm³' },
  { type: 'gaz', libelle: 'Gaz', unite: 'm³' },
];

/** Facultatif : seulement si l'immeuble a un chauffage collectif avec comptage. */
export const CHAUFFAGE = { type: 'chauffage' as const, libelle: 'Chauffage collectif', unite: 'kWh ou unités' };
export const EAU: TypeCompteur[] = ['eau_froide', 'eau_chaude'];

/** Liste minimale du mobilier d'un meublé (décret n° 2015-981, art. 2). Mêmes codes que la table ref_mobilier_decret. */
export const MOBILIER_DECRET: { code: string; libelle: string }[] = [
  { code: 'literie', libelle: 'Literie avec couette ou couverture' },
  { code: 'occultation', libelle: 'Volets ou rideaux occultants dans les chambres' },
  { code: 'plaques', libelle: 'Plaques de cuisson' },
  { code: 'four', libelle: 'Four ou four à micro-ondes' },
  { code: 'refrigerateur', libelle: 'Réfrigérateur avec congélateur ou compartiment à −6 °C' },
  { code: 'vaisselle', libelle: 'Vaisselle pour les repas' },
  { code: 'ustensiles', libelle: 'Ustensiles de cuisine' },
  { code: 'table_sieges', libelle: 'Table et sièges' },
  { code: 'rangements', libelle: 'Étagères de rangement' },
  { code: 'luminaires', libelle: 'Luminaires' },
  { code: 'entretien', libelle: 'Matériel d’entretien ménager' },
];

export interface DonneesControle {
  type: 'entrant' | 'sortant' | 'releve';
  meuble: boolean;
  /** Garage ou parking : ni compteur ni inventaire attendus. */
  sansCompteurs: boolean;
  entreeConnue: boolean;
  /** Date de l'état des lieux et, pour une sortie, celle de l'entrée de référence (ISO). */
  dateEdl?: string | null;
  dateEntree?: string | null;
  parties: { role: string; nom: string; prenom?: string | null; email?: string | null; telephone?: string | null; adresse?: string | null; nouvelle_adresse: string | null; represente_id: string | null;
    siret?: string | null; carte_pro_numero?: string | null; carte_pro_cci?: string | null; personne_morale?: boolean | null }[];
  pieces: { id: string; nom: string }[];
  /** `etat_entree` : à la sortie, l'état constaté à l'entrée pour le même élément (s'il est connu). */
  elements: { id: string; piece_id: string; libelle: string; categorie?: string; etat: Etat | null; observations: string | null; etat_entree?: Etat | null }[];
  compteurs: { type: TypeCompteur; absent: boolean; collectif?: boolean; verifie?: boolean; index_1: number | null; index_2: number | null; double_tarif: boolean; numero: string | null }[];
  cles: { nombre: number; destination: string; origine_id?: string | null; nombre_entree?: number | null }[];
  inventaire: { code_decret: string | null }[];
  photos: { element_id: string | null; compteur_type: string | null; objet?: string | null }[];
}

export interface Alerte {
  /** « bloquant » : mention obligatoire manquante. « conseil » : ce qui renforce la preuve. */
  niveau: 'bloquant' | 'conseil';
  message: string;
  /** Chemin de l'étape à corriger, relatif à l'état des lieux. */
  vers: string;
  action: string;
  /** Il manque une photo : l'écran des contrôles propose de la prendre sur place, sans changer de page. */
  photo?: { piece_id: string; element_id: string } | { compteur_type: TypeCompteur } | { objet: 'cles' };
}

// ── Formats (purs : les mêmes dans l'application et sur le serveur) ───────────────────────────
/** SIRET : 14 chiffres dont la somme de contrôle (Luhn) est un multiple de 10. */
export function siretValide(v: string): boolean {
  const s = v.replace(/\s/g, '');
  if (!/^\d{14}$/.test(s)) return false;
  let somme = 0;
  for (let i = 0; i < 14; i++) {
    let n = Number(s[13 - i]);
    if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; }
    somme += n;
  }
  return somme % 10 === 0;
}
/** Carte professionnelle : « CPI » puis 4, 4 et 9 chiffres (CCI, année, numéro d'ordre), avec ou sans espaces. */
export function carteProValide(v: string): boolean {
  return /^CPI\d{17}$/.test(v.replace(/[\s.-]/g, '').toUpperCase());
}
/** « cpi34022018000030123 » → « CPI 3402 2018 000 030 123 » ; la saisie telle quelle si elle n'a pas la forme attendue. */
export function ecrireCartePro(v: string): string {
  const s = v.replace(/[\s.-]/g, '').toUpperCase();
  return /^CPI\d{17}$/.test(s) ? `CPI ${s.slice(3, 7)} ${s.slice(7, 11)} ${s.slice(11, 14)} ${s.slice(14, 17)} ${s.slice(17, 20)}` : v.trim();
}
/** Téléphone : français (0X XX XX XX XX, avec ou sans séparateurs) ou international (+ suivi de 8 à 15 chiffres). */
export function telephoneValide(v: string): boolean {
  const s = v.replace(/[\s.\-()]/g, '');
  return /^0[1-9]\d{8}$/.test(s) || /^\+[1-9]\d{7,14}$/.test(s) || /^00[1-9]\d{7,14}$/.test(s);
}
/** Le jour, à l'heure de Paris, d'un instant ISO : « 2026-12-02 ». */
export function jourParis(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
const jourFr = (jour: string) => jour.split('-').reverse().join('/');
const ecartJours = (a: string, b: string) => Math.round((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000);

const RANG_ETAT: Record<string, number> = { neuf: 0, bon: 1, usage: 2, mauvais: 3, hors_service: 4 };
/**
 * Un élément est « à signaler » s'il est en mauvais état ou hors service — sauf, à la sortie, s'il l'était
 * déjà à l'entrée et n'a pas empiré : ce n'est pas une dégradation du locataire, rien de neuf à prouver.
 */
export function estASignaler(e: { etat: Etat | null; etat_entree?: Etat | null }): boolean {
  if (e.etat !== 'mauvais' && e.etat !== 'hors_service') return false;
  const avant = e.etat_entree ? RANG_ETAT[e.etat_entree] : undefined;
  return avant === undefined || RANG_ETAT[e.etat] > avant;
}
/** Absence déclarée d'un compteur : le même intitulé à l'écran et sur le document. */
export const ABSENCE_COMPTEUR: Record<TypeCompteur, string> = {
  electricite: 'Pas de compteur individuel',
  eau_froide: 'Pas de compteur individuel',
  eau_chaude: 'Pas de compteur d’eau chaude (ballon ou chaudière individuels, ou collectif sans comptage)',
  gaz: 'Pas de gaz dans le logement',
  chauffage: 'Chauffage individuel : rien à relever ici',
};

/** « Réfrigérateur (−6 °C) » → « réfrigérateur (−6 °C) » : seule l'initiale passe en minuscule ; un sigle (« VMC ») reste tel quel. */
export const enCoursDePhrase = (s: string): string => (/^\p{Lu}\p{Ll}/u.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

export interface PhotoObligatoire { libelle: string; faite: boolean; detail: string }
/**
 * Les photos sans lesquelles le document ne peut pas être généré, annoncées dès le début de la visite :
 * chaque compteur relevé, le trousseau de clés, le détecteur de fumée, la ventilation.
 */
export function photosObligatoires(d: DonneesControle): PhotoObligatoire[] {
  const liste: PhotoObligatoire[] = [];
  const a = (element_id: string) => d.photos.some((ph) => ph.element_id === element_id);
  if (!d.sansCompteurs) {
    const aRelever = COMPTEURS.filter((c) => { const r = d.compteurs.find((x) => x.type === c.type); return !r || (!r.absent && !r.collectif); });
    const faites = aRelever.filter((c) => d.photos.some((ph) => ph.compteur_type === c.type)).length;
    liste.push({ libelle: 'Compteurs', faite: faites === aRelever.length, detail: aRelever.length ? `une photo par compteur relevé (${faites} sur ${aRelever.length})` : 'aucun compteur individuel à relever' });
  }
  liste.push({ libelle: 'Trousseau de clés', faite: d.photos.some((ph) => ph.objet === 'cles'), detail: 'toutes les clés, badges et télécommandes ensemble' });
  const existe = (e: DonneesControle['elements'][number]) => e.etat !== 'sans_objet';
  const daaf = d.elements.filter((x) => x.categorie === 'daaf' && existe(x));
  if (daaf.length) liste.push({ libelle: 'Détecteur de fumée', faite: daaf.every((e) => a(e.id)), detail: 'une photo de chaque détecteur' });
  const vmc = d.elements.filter((x) => x.categorie === 'vmc' && existe(x));
  if (vmc.length) liste.push({ libelle: 'VMC / aération', faite: vmc.some((e) => a(e.id)), detail: 'une photo au moins dans le logement' });
  return liste;
}

const pluriel = (n: number, un: string, plusieurs: string) => `${n} ${n > 1 ? plusieurs : un}`;

export function controler(d: DonneesControle, maintenant: Date = new Date()): Alerte[] {
  const a: Alerte[] = [];
  const bloquant = (message: string, vers: string, action: string) => a.push({ niveau: 'bloquant', message, vers, action });
  const conseil = (message: string, vers: string, action: string) => a.push({ niveau: 'conseil', message, vers, action });

  // Date : pas dans le futur (un état des lieux constate ce qui est), une sortie pas avant son entrée.
  const jour = d.dateEdl ? jourParis(d.dateEdl) : '', aujourdhui = jourParis(maintenant);
  if (jour) {
    const ecart = ecartJours(jour, aujourdhui);
    if (ecart > 0) bloquant(`L’état des lieux est daté du ${jourFr(jour)}, dans le futur : il ne peut être ni finalisé ni signé avant ce jour.`, '', 'Corriger la date');
    else if (ecart < -30) conseil(`L’état des lieux est daté du ${jourFr(jour)}, il y a plus de trente jours. Vérifiez la date.`, '', 'Vérifier la date');
    const entree = d.dateEntree ? (/^\d{4}-\d{2}-\d{2}$/.test(d.dateEntree) ? d.dateEntree : jourParis(d.dateEntree)) : '';
    if (d.type === 'sortant' && entree && ecartJours(jour, entree) < 0)
      bloquant(`La sortie est datée du ${jourFr(jour)}, avant l’état des lieux d’entrée (${jourFr(entree)}).`, '', 'Corriger la date');
  }

  // Parties
  const nommes = (role: string) => d.parties.filter((p) => p.role === role && p.nom.trim());
  if (!nommes('bailleur').length) bloquant('Le bailleur n’est pas identifié.', 'parties', 'Compléter les parties');
  if (!nommes('locataire').length) bloquant('Aucun locataire n’est identifié.', 'parties', 'Compléter les parties');
  if (d.parties.some((p) => !p.nom.trim())) bloquant('Une partie n’a pas de nom.', 'parties', 'Compléter les parties');
  // Décret n° 2016-382, art. 2 : domicile ou siège social du bailleur ; nom et domicile ou siège des mandataires.
  if (nommes('bailleur').some((p) => !p.adresse?.trim())) bloquant('L’adresse du bailleur (domicile ou siège) est obligatoire.', 'parties', 'Compléter les parties');
  if (d.parties.some((p) => p.role.startsWith('mandataire') && p.nom.trim() && !p.adresse?.trim())) bloquant('L’adresse du mandataire est obligatoire.', 'parties', 'Compléter les parties');
  // Personne physique : nom et prénom. La règle ne vaut que pour les parties où la question a été posée
  // (« personne_morale » renseigné) : les parties plus anciennes, ou reçues d'un bail, ne sont pas bloquées après coup.
  for (const p of d.parties.filter((x) => (x.role === 'bailleur' || x.role === 'locataire') && x.nom.trim() && x.personne_morale === false && !x.prenom?.trim()))
    bloquant(`${p.nom.trim()} : le prénom manque (ou cochez « Société » s’il ne s’agit pas d’une personne).`, 'parties', 'Compléter les parties');
  for (const p of d.parties.filter((x) => x.telephone?.trim() && !telephoneValide(x.telephone)))
    conseil(`${p.nom.trim() || 'Une partie'} : le numéro de téléphone n’a pas une forme reconnue.`, 'parties', 'Compléter les parties');
  {
    const courriels = (role: string) => d.parties.filter((x) => x.role === role).map((x) => x.email?.trim().toLowerCase()).filter(Boolean);
    if (courriels('bailleur').some((e) => courriels('locataire').includes(e)))
      conseil('Le bailleur et le locataire ont la même adresse e-mail : chacun doit recevoir son exemplaire à sa propre adresse.', 'parties', 'Compléter les parties');
  }
  // Mandataire professionnel : SIRET et carte professionnelle (numéro, CCI de délivrance) figurent sur le document.
  // Une valeur saisie doit avoir la bonne forme ; l'absence est signalée sans bloquer (un proche peut représenter le bailleur).
  for (const p of d.parties.filter((x) => x.role.startsWith('mandataire') && x.nom.trim())) {
    const siret = p.siret?.trim() ?? '', carte = p.carte_pro_numero?.trim() ?? '';
    if (siret && !siretValide(siret)) bloquant(`${p.nom.trim()} : le SIRET n’est pas valide (14 chiffres).`, 'parties', 'Compléter les parties');
    if (carte && !carteProValide(carte)) bloquant(`${p.nom.trim()} : le numéro de carte professionnelle n’a pas la forme attendue (CPI suivi de 17 chiffres).`, 'parties', 'Compléter les parties');
    if (carte && !p.carte_pro_cci?.trim()) bloquant(`${p.nom.trim()} : indiquez la CCI qui a délivré la carte professionnelle.`, 'parties', 'Compléter les parties');
    if (p.role === 'mandataire_bailleur' && !carte && !siret) conseil(`${p.nom.trim()} : si le mandataire est un professionnel, son SIRET et sa carte professionnelle doivent figurer sur le document.`, 'parties', 'Compléter les parties');
  }
  if (d.type === 'sortant') {
    if (nommes('locataire').some((p) => !p.nouvelle_adresse?.trim()))
      bloquant('Sortie : la nouvelle adresse du locataire est obligatoire.', 'parties', 'Compléter les parties');
    if (!d.entreeConnue)
      conseil('Sans état des lieux d’entrée précis, une retenue sur le dépôt de garantie est très difficile à justifier.', '', 'Voir l’état des lieux');
  }

  // Pièces
  if (!d.pieces.length) bloquant('Aucune pièce n’est décrite.', '', 'Ajouter une pièce');
  for (const p of d.pieces) {
    const els = d.elements.filter((x) => x.piece_id === p.id);
    const sansEtat = els.filter((x) => x.etat === null).length;
    if (!els.length) bloquant(`${p.nom} : aucun élément décrit.`, `pieces/${p.id}`, 'Ouvrir la pièce');
    else if (sansEtat) bloquant(`${p.nom} : ${pluriel(sansEtat, 'élément sans état', 'éléments sans état')}.`, `pieces/${p.id}`, 'Ouvrir la pièce');
    // Sortie : un élément déjà mauvais à l'entrée et resté tel n'appelle ni observation ni photo nouvelles.
    const muets = els.filter((x) => estASignaler(x) && !x.observations?.trim());
    if (muets.length)
      conseil(`${p.nom} : ${muets.map((x) => enCoursDePhrase(x.libelle)).join(', ')} en mauvais état sans observation. Décrivez le défaut : c’est ce qui fera preuve.`, `pieces/${p.id}`, 'Ouvrir la pièce');
    const sansPhoto = els.filter((x) => estASignaler(x) && !d.photos.some((ph) => ph.element_id === x.id));
    if (sansPhoto.length)
      conseil(`${p.nom} : ${sansPhoto.map((x) => enCoursDePhrase(x.libelle)).join(', ')} en mauvais état sans photo. Une photo datée appuie la description.`, `pieces/${p.id}`, 'Ouvrir la pièce');
  }

  // Compteurs : chacun est relevé, ou déclaré absent. Jamais laissé vide.
  if (!d.sansCompteurs) {
    for (const c of COMPTEURS) {
      const releve = d.compteurs.find((x) => x.type === c.type);
      // Un compteur collectif se déclare ; son index, quand il est accessible, reste facultatif.
      if (!releve || (!releve.absent && !releve.collectif && releve.index_1 === null))
        bloquant(`${c.libelle} : compteur non relevé. Indiquez l’index, ou qu’il n’y a pas de compteur.`, 'compteurs', 'Aller aux compteurs');
      else if (!releve.absent && !releve.collectif) {
        if (EAU.includes(c.type) && !releve.verifie) conseil(`${c.libelle} : vérifiez que ce compteur est bien celui du logement (faites couler l’eau : il doit tourner).`, 'compteurs', 'Aller aux compteurs');
        if (releve.double_tarif && releve.index_2 === null) bloquant(`${c.libelle} : l’index heures creuses manque.`, 'compteurs', 'Aller aux compteurs');
        if (!releve.numero?.trim()) conseil(`${c.libelle} : le numéro du compteur n’est pas noté.`, 'compteurs', 'Aller aux compteurs');
        // La photo fait foi de l'index : elle est exigée pour tout compteur relevé.
        if (!d.photos.some((ph) => ph.compteur_type === c.type)) a.push({ niveau: 'bloquant', message: `${c.libelle} : la photo du compteur est obligatoire.`, vers: 'compteurs', action: 'Aller aux compteurs', photo: { compteur_type: c.type } });
      }
    }
  }

  // Sécurité : le détecteur de fumée (obligatoire dans tout logement, art. L.142-1 et R.142-2 du code de la
  // construction et de l'habitation — référence à vérifier) et la ventilation se prouvent par une photo.
  const present = (e: DonneesControle['elements'][number]) => e.etat !== null && e.etat !== 'sans_objet';
  for (const e of d.elements.filter((x) => x.categorie === 'daaf' && present(x)))
    if (!d.photos.some((ph) => ph.element_id === e.id)) a.push({ niveau: 'bloquant', message: `${e.libelle} : la photo est obligatoire.`, vers: `pieces/${e.piece_id}`, action: 'Voir dans la pièce', photo: { piece_id: e.piece_id, element_id: e.id } });
  const vmc = d.elements.filter((x) => x.categorie === 'vmc' && present(x));
  if (vmc.length && !vmc.some((e) => d.photos.some((ph) => ph.element_id === e.id)))
    a.push({ niveau: 'bloquant', message: 'VMC / aération : au moins une photo est obligatoire.', vers: `pieces/${vmc[vmc.length - 1].piece_id}`, action: 'Voir dans la pièce', photo: { piece_id: vmc[vmc.length - 1].piece_id, element_id: vmc[vmc.length - 1].id } });

  // Clés
  if (!d.cles.length) bloquant('Aucune clé n’est décrite.', 'cles', 'Aller aux clés');
  // À la sortie, une clé reprise de l'entrée peut ne pas avoir été rendue : zéro restituée est une réponse.
  else if (d.cles.some((k) => !k.destination.trim() || (k.nombre < 1 && !(d.type === 'sortant' && k.nombre_entree != null))))
    bloquant('Une clé n’a pas de destination ou de nombre.', 'cles', 'Aller aux clés');
  if (d.type === 'sortant') {
    const manquantes = d.cles.filter((k) => k.nombre_entree != null && k.nombre < k.nombre_entree);
    if (manquantes.length) conseil(`Clés : ${manquantes.map((k) => `${enCoursDePhrase(k.destination.trim()) || 'une clé'} (${k.nombre} sur ${k.nombre_entree})`).join(', ')} non restituées en totalité. L’écart figure sur le document.`, 'cles', 'Aller aux clés');
  }
  // La photo du trousseau prouve ce qui a été remis : elle est exigée dès qu'une clé est décrite.
  if (d.cles.length && !d.photos.some((ph) => ph.objet === 'cles'))
    a.push({ niveau: 'bloquant', message: 'Clés : la photo du trousseau est obligatoire.', vers: 'cles', action: 'Aller aux clés', photo: { objet: 'cles' } });

  // Meublé : liste minimale du décret
  if (d.meuble && !d.sansCompteurs) {
    const presents = new Set(d.inventaire.map((i) => i.code_decret));
    const manquants = MOBILIER_DECRET.filter((m) => !presents.has(m.code));
    if (manquants.length)
      bloquant(`Meublé : il manque ${manquants.map((m) => enCoursDePhrase(m.libelle)).join(' ; ')} (décret n° 2015-981).`, 'inventaire', 'Compléter l’inventaire');
  }
  return a;
}
