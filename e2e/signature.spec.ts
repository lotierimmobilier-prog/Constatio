import { execFileSync } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { photoTrousseau } from './trousseau';
import { expect, test, type Page } from '@playwright/test';

const BASE = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const sql = (requete: string) => execFileSync('psql', [BASE, '-At', '-v', 'ON_ERROR_STOP=1', '-c', requete], { encoding: 'utf8' }).trim();
const email = `zzrec-sig-${Date.now()}@constatio.test`;
const captures = process.env.CAPTURES;
const CLE = (readFileSync('.env.production.local', 'utf8').match(/VITE_SUPABASE_(?:ANON|PUBLISHABLE)_KEY=(.+)/) ?? [])[1]?.trim() ?? '';
const dossier = mkdtempSync(join(tmpdir(), 'cst-sig-'));
const texte = (fichier: string) => execFileSync('pdftotext', ['-layout', fichier, '-'], { encoding: 'utf8' }).replace(/\s+/g, ' ');

/** Trace une signature au doigt dans la zone prévue. */
async function tracer(page: Page) {
  const pad = page.getByTestId('pad');
  await pad.scrollIntoViewIfNeeded();
  const b = (await pad.boundingBox())!;
  await page.mouse.move(b.x + 30, b.y + b.height * 0.7);
  await page.mouse.down();
  for (const [dx, dy] of [[0.25, 0.2], [0.4, 0.8], [0.6, 0.25], [0.8, 0.7], [0.92, 0.4]]) await page.mouse.move(b.x + b.width * dx, b.y + b.height * dy, { steps: 6 });
  await page.mouse.up();
}

test('signature : sur place puis à distance, exemplaire signé et dossier de preuve', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await page.goto('/inscription');
  await page.getByLabel('Nom', { exact: true }).fill('ZZREC Vidal');
  await page.getByLabel('Adresse e-mail').fill(email);
  await page.getByLabel('Mot de passe').fill('zzrec-motdepasse-1');
  await page.getByLabel(/J’accepte/).check();
  await page.getByRole('button', { name: 'Créer mon compte' }).click();
  await page.getByRole('link', { name: 'Nouvel état des lieux' }).click();
  await page.locator('label').filter({ hasText: /^Garage \/ parking$/ }).click();
  await page.getByLabel('Adresse', { exact: true }).fill('8 rue de la Signature');
  await page.getByLabel('Code postal').fill('34500');
  await page.getByLabel('Ville').fill('Béziers');
  await page.getByLabel('Nom du logement').fill('ZZREC Garage signature');
  await page.getByRole('button', { name: 'Créer le brouillon' }).click();
  await expect(page.getByTestId('reprendre')).toBeVisible();
  await expect(page.getByTestId('envoi')).toHaveCount(0, { timeout: 20_000 });

  const edl = page.url().match(/edl\/([0-9a-f-]{36})/)![1];
  const org = sql(`select organisation_id from public.edl where id = '${edl}'`);
  sql(`update public.edl_parties set adresse = '1 rue des Tests, 34500 Béziers' where edl_id = '${edl}' and role = 'bailleur';
       update public.edl_elements set etat = 'bon' where edl_id = '${edl}';
       insert into public.edl_parties (edl_id, role, civilite, prenom, nom, ordre) values ('${edl}', 'locataire', 'M.', 'Hugo', 'ZZREC Marty', 1);
       update public.edl_parties set email = case role when 'locataire' then 'hugo.marty@constatio.test' else 'bailleur.vidal@constatio.test' end where edl_id = '${edl}';
       insert into public.edl_cles (edl_id, nature, nombre, destination) values ('${edl}', 'cle', 1, 'Porte du garage');
       update public.organisations set signabail_compte_id = 'ws_zzrec_${edl}' where id = '${org}';
       update public.edl set signabail_bail_id = 'bail_zzrec_1' where id = '${edl}';
       delete from public.credit_lots where organisation_id = '${org}';
       insert into public.credit_lots (organisation_id, origine, quantite, restant, expire_le) values ('${org}', 'geste_commercial', 1, 1, now() + interval '1 year');`);
  // Liaison Quittancio : le compte est relié avant la signature, vers un faux Quittancio tenu par ce test.
  const quittancio: { signature: string; corps: string }[] = [];
  const fauxQuittancio = createServer((q, rep) => {
    let corps = '';
    q.on('data', (d) => { corps += d; });
    q.on('end', () => {
      quittancio.push({ signature: String(q.headers['x-partenaire-signature'] ?? ''), corps });
      rep.setHeader('Content-Type', 'application/json');
      // Comme le vrai : un message d'essai est contrôlé puis ignoré.
      rep.end(JSON.stringify({ statut: q.url === '/api/liaison/documents' ? (JSON.parse(corps).test ? 'ignore' : 'recu') : 'inconnu' }));
    });
  });
  await new Promise<void>((ok) => fauxQuittancio.listen(54397, '127.0.0.1', ok));
  const SECRET_Q = 'ZZREC0123456789abcdefghijklmnopqrstuv';
  sql(`insert into private.cles_service (nom, valeur) values ('quittancio_url', 'http://127.0.0.1:54397/api/liaison'), ('quittancio_secret', '${SECRET_Q}') on conflict (nom) do update set valeur = excluded.valeur;
       select public.quittancio_relier_enregistrer('${org}', (select user_id from public.organisation_membres where organisation_id = '${org}' and role = 'proprietaire'), '${email}', 'Agence ZZREC');`);
  await photoTrousseau(page, edl);
  await page.goto(`/app/edl/${edl}/apercu`);
  await page.getByTestId('generer').click();
  await page.getByTestId('renonciation').check();
  await page.getByTestId('confirmer-generation').click();
  await expect(page.getByText('Document généré.')).toBeVisible({ timeout: 60_000 });
  const empreinte = (await page.getByTestId('empreinte').innerText()).replace('Empreinte SHA-256 : ', '').trim();
  await expect(page.getByTestId('reste-signatures')).toContainText('2 signatures attendues');

  // ── Le bailleur signe sur place ────────────────────────────────────────────────
  const bailleur = page.getByTestId('signataire-bailleur');
  await bailleur.getByTestId('signer-ici').click();
  await expect(page.getByTestId('pad')).toHaveCount(0); // pas de signature sans avoir confirmé la lecture
  await bailleur.getByRole('checkbox').check();
  await expect(page.getByTestId('valider-signature')).toBeDisabled(); // ni sans tracé
  await tracer(page);
  if (captures) await page.screenshot({ path: `${captures}/26-signature-sur-place.png`, fullPage: true });
  await page.getByTestId('valider-signature').click();
  await expect(bailleur.getByText('Signé', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('reste-signatures')).toContainText('1 signature attendue');
  expect(sql(`select mode || ' ' || pdf_sha256 || ' ' || (ip is not null) from public.edl_signatures where edl_id = '${edl}'`)).toBe(`sur_place ${empreinte} true`);
  // Une signature est posée : plus de correction possible.
  await page.getByTestId('rouvrir').click();
  await expect(page.getByText(/Une partie a déjà signé/)).toBeVisible();

  // ── Le locataire signe à distance, sans compte ─────────────────────────────────
  const locataire = page.getByTestId('signataire-locataire');
  await locataire.getByTestId('creer-lien').click();
  const lien = (await page.getByTestId('lien-signature').innerText()).trim();
  expect(lien).toMatch(/^http:\/\/127\.0\.0\.1:5173\/signer\/[A-Za-z0-9_-]{40,}$/);
  // Seule l'empreinte du jeton est en base.
  expect(sql(`select count(*) from public.edl_jetons where edl_id = '${edl}' and jeton_hash = '${createHash('sha256').update(lien.split('/').pop()!).digest('hex')}'`)).toBe('1');

  // Le lien se transmet directement : WhatsApp, SMS, e-mail ou copie.
  await expect(page.getByTestId('partage-whatsapp')).toHaveAttribute('href', /^https:\/\/wa\.me\/\d*\?text=Bonjour/);
  await expect(page.getByTestId('partage-sms')).toHaveAttribute('href', /^sms:/);
  await expect(page.getByTestId('partage-courriel')).toHaveAttribute('href', /^mailto:hugo\.marty%40constatio\.test\?subject=/);
  await expect(page.getByTestId('partage-copier')).toBeVisible();
  // Demander un second lien n'annule pas le premier : celui qu'on vient d'envoyer reste valable.
  await locataire.getByTestId('creer-lien').click();
  await expect(page.getByTestId('lien-signature')).not.toHaveText(lien);
  expect(sql(`select count(*) from public.edl_jetons where edl_id = '${edl}' and usage = 'signature' and utilise_le is null`)).toBe('2');

  const ailleurs = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p2 = await ailleurs.newPage();
  await p2.goto('/signer/' + 'x'.repeat(43));
  await expect(p2.getByText(/Ce lien de signature n’est plus valable/)).toBeVisible();
  await p2.goto(lien);
  await expect(p2.getByTestId('signataire')).toHaveText('M. Hugo ZZREC Marty');
  await expect(p2.getByText('Mode test : cette signature est une démonstration, sans valeur.')).toBeVisible();
  await expect(p2.getByText('8 rue de la Signature, 34500 Béziers')).toBeVisible();
  // Le document proposé à la lecture est bien celui dont l'empreinte est annoncée.
  const aLire = await p2.request.get((await p2.getByTestId('lire-document').getAttribute('href'))!);
  expect(createHash('sha256').update(await aLire.body()).digest('hex')).toBe(empreinte);
  await p2.getByRole('checkbox').check();
  await tracer(p2);
  if (captures) await p2.screenshot({ path: `${captures}/27-signature-a-distance.png`, fullPage: true });
  await p2.getByTestId('valider-signature').click();
  await expect(p2.getByText(/Vous avez signé le/)).toBeVisible({ timeout: 60_000 });
  await expect(p2.getByText(/Toutes les parties ont signé/)).toBeVisible();
  await expect(p2.getByTestId('lire-document')).toHaveText('Ouvrir l’exemplaire signé');
  if (captures) await p2.screenshot({ path: `${captures}/28-signe-a-distance.png`, fullPage: true });
  await ailleurs.close();

  // ── Côté propriétaire : l'état des lieux est signé, l'exemplaire est là ────────────
  expect(sql(`select statut from public.edl where id = '${edl}'`)).toBe('signe');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Document signé', exact: true })).toBeVisible();
  const empreinteSigne = (await page.getByTestId('empreinte-signe').innerText()).replace('Empreinte SHA-256 : ', '').trim();
  const octets = await (await page.request.get((await page.getByTestId('ouvrir-signe').getAttribute('href'))!)).body();
  expect(createHash('sha256').update(octets).digest('hex')).toBe(empreinteSigne);
  const fichier = join(dossier, 'signe.pdf');
  writeFileSync(fichier, octets);
  if (captures) writeFileSync(`${captures}/signe.pdf`, octets);
  const t = texte(fichier);
  for (const attendu of ['Dossier de preuve des signatures', 'MODE TEST', empreinte, 'Bailleur — ZZREC Vidal', 'Locataire — M. Hugo ZZREC Marty', "Sur place, sur l'appareil", 'À distance, par lien personnel', 'Lu et approuvé — signé électroniquement'])
    expect(t, attendu).toContain(attendu);
  expect(sql(`select string_agg(evenement, ',' order by id) from public.edl_journal where edl_id = '${edl}' and evenement in ('signature', 'lien_cree', 'signe')`)).toBe('signature,lien_cree,lien_cree,signature,signe');
  // Le lien a servi : il ne signe plus rien.
  expect(sql(`select count(*) from public.edl_jetons where edl_id = '${edl}' and utilise_le is null`)).toBe('0');
  if (captures) await page.screenshot({ path: `${captures}/29-document-signe.png`, fullPage: true });

  // ── Quittancio : l'état des lieux signé part vers le compte relié ───────────────────────────
  try {
    expect(sql(`select statut || ' ' || message_id from public.quittancio_envois where edl_id = '${edl}'`)).toBe(`attente constatio-edl-termine-${edl}`);
    const vider = async () => (await fetch('http://127.0.0.1:54321/functions/v1/quittancio', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-releve': sql('select public.cle_releve()') }, body: '{"action":"expedier"}' })).json();
    const signatureValide = (m: { signature: string; corps: string }) => {
      const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(m.signature) ?? [];
      return !!t && createHmac('sha256', SECRET_Q).update(`${t}.${m.corps}`).digest('hex') === v1;
    };
    // Mode test : le message part quand même, marqué « test: true » ; Quittancio le contrôle et répond « ignore ».
    expect(await vider()).toMatchObject({ statut: 'ok', traites: 1, essais: 1, envoyes: 0, abandonnes: 0 });
    expect(quittancio).toHaveLength(1);
    expect(signatureValide(quittancio[0])).toBe(true);
    const essai = JSON.parse(quittancio[0].corps);
    expect(essai).toMatchObject({ id: `constatio-edl-termine-${edl}`, source: 'constatio', type: 'edl.termine', test: true, compte: { id: org, email }, logement: { adresse: '8 rue de la Signature', code_postal: '34500', ville: 'Béziers' }, locataires: [{ nom: 'ZZREC Marty' }] });
    expect(essai.document.sha256).toBe(empreinteSigne);
    expect(createHash('sha256').update(Buffer.from(essai.document.pdf_base64, 'base64')).digest('hex')).toBe(empreinteSigne);
    // Minimisation : ni prénom, ni adresse e-mail de locataire.
    expect(quittancio[0].corps).not.toContain('hugo.marty');
    expect(quittancio[0].corps).not.toContain('Hugo');
    expect(sql(`select statut || ' ' || resultat || ' ' || essai || ' ' || (octets > 1000) || ' ' || coalesce(motif, 'aucun') from public.quittancio_envois where edl_id = '${edl}'`)).toBe('envoye ignore true true aucun');
    expect(sql(`select details ->> 'resultat' from public.edl_journal where edl_id = '${edl}' and evenement = 'quittancio_envoye'`)).toBe('ignore');
    // Rien ne repart tout seul une fois l'essai conclu.
    expect(await vider()).toMatchObject({ traites: 0 });
    // Hors mode test, après un renvoi : le même identifiant, « test: false », et Quittancio range le document.
    sql(`update public.parametres set valeur = 'false' where cle = 'mode_test';
         update public.quittancio_envois set statut = 'attente', resultat = null, termine_le = null, prochain_essai = now() where edl_id = '${edl}';`);
    expect(await vider()).toMatchObject({ traites: 1, envoyes: 1, essais: 0 });
    expect(JSON.parse(quittancio[1].corps)).toMatchObject({ id: `constatio-edl-termine-${edl}`, test: false });
    expect(signatureValide(quittancio[1])).toBe(true);
    expect(sql(`select statut || ' ' || resultat || ' ' || essai from public.quittancio_envois where edl_id = '${edl}'`)).toBe('envoye recu false');
    // PDF plus lourd que la limite : rien ne part, la taille est gardée pour un renvoi après réglage.
    sql(`update public.parametres set valeur = '1048576' where cle = 'quittancio_pdf_max_octets';
         update public.quittancio_envois set statut = 'attente', resultat = null, termine_le = null, prochain_essai = now() where edl_id = '${edl}';`);
    expect(Number(sql(`select octets from public.quittancio_envois where edl_id = '${edl}'`))).toBeLessThan(1048576);
    // Sans réglage ni secret : la file attend, sans consommer d'essai, en mode test comme en mode réel.
    sql(`update public.parametres set valeur = 'true' where cle = 'mode_test'; delete from private.cles_service where nom = 'quittancio_secret'`);
    const essaisAvant = sql(`select tentatives from public.quittancio_envois where edl_id = '${edl}'`);
    expect(await vider()).toMatchObject({ statut: 'ok', en_attente: 1, motif: 'quittancio_non_regle' });
    expect(sql(`select tentatives || ' ' || statut from public.quittancio_envois where edl_id = '${edl}'`)).toBe(`${essaisAvant} attente`);
    expect(quittancio).toHaveLength(2);
  } finally {
    sql(`update public.parametres set valeur = 'true' where cle = 'mode_test'; update public.parametres set valeur = '2097152' where cle = 'quittancio_pdf_max_octets';
         delete from private.cles_service where nom like 'quittancio_%'; delete from public.quittancio_envois where edl_id = '${edl}'; delete from public.liaison_quittancio where organisation_id = '${org}';`);
    await new Promise<void>((ok) => fauxQuittancio.close(() => ok()));
  }

  // ── E-mails : à la signature, chaque partie reçoit le lien de son exemplaire ─────────────
  expect(sql(`select type || ' ' || (envoye_le is null) from public.courriels where edl_id = '${edl}'`)).toBe('document_signe true');
  await fetch('http://127.0.0.1:54324/api/v1/messages', { method: 'DELETE' });
  const expedier = async () => (await fetch('http://127.0.0.1:54321/functions/v1/courriel', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-releve': sql('select public.cle_releve()') }, body: '{"action":"expedier"}' })).json();
  const boite = async (destinataire: string) => {
    const liste = (await (await fetch('http://127.0.0.1:54324/api/v1/messages')).json()).messages as { ID: string; To: { Address: string }[]; Subject: string }[];
    const m = liste.find((x) => x.To[0].Address === destinataire);
    return m ? { sujet: m.Subject, ...((await (await fetch(`http://127.0.0.1:54324/api/v1/message/${m.ID}`)).json()) as { Text: string; HTML: string; From: { Address: string; Name: string } }) } : null;
  };
  expect((await fetch('http://127.0.0.1:54321/functions/v1/courriel', { method: 'POST', headers: { 'x-releve': 'faux' }, body: '{}' })).status).toBe(401);
  // Mode test : rien ne part.
  expect(await expedier()).toMatchObject({ statut: 'ok', envoyes: 0 });
  expect(sql(`select note from public.courriels where edl_id = '${edl}'`)).toBe('retenu : mode test');
  expect(await boite('hugo.marty@constatio.test')).toBeNull();
  // Mode réel, boîte réglée : les deux parties reçoivent leur lien personnel.
  sql(`update public.parametres set valeur = 'false' where cle = 'mode_test';
       insert into private.cles_service (nom, valeur) values ('smtp_utilisateur', 'bonjour@constatio.test'), ('smtp_mot_de_passe', 'zzrec-boite-1'), ('smtp_hote', '127.0.0.1:54329') on conflict (nom) do update set valeur = excluded.valeur;
       update public.courriels set envoye_le = null, tentatives = 0, note = null where edl_id = '${edl}';`);
  try {
    expect(await expedier()).toMatchObject({ statut: 'ok', envoyes: 2, echecs: 0 });
    const recu = (await boite('hugo.marty@constatio.test'))!;
    expect(recu.sujet).toBe('Votre état des lieux d’entrée signé — 8 rue de la Signature, 34500 Béziers');
    expect(recu.From).toMatchObject({ Address: 'bonjour@constatio.test', Name: 'Constatio' });
    expect(recu.Text).toContain('Bonjour M. Hugo ZZREC Marty,');
    expect(recu.Text).toContain('Vous disposez de dix jours');
    const lienRecu = /http:\/\/127\.0\.0\.1:5173\/reserves\/[A-Za-z0-9_-]{40,}/.exec(recu.Text)![0];
    expect(recu.HTML).toContain(lienRecu);
    expect((await boite('bailleur.vidal@constatio.test'))!.Text).toContain('Le locataire dispose de dix jours');
    // Le lien reçu ouvre bien l'exemplaire signé, sans compte.
    const parMail = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const p4 = await parMail.newPage();
    await p4.goto(lienRecu);
    await expect(p4.getByTestId('locataire')).toHaveText('M. Hugo ZZREC Marty');
    await expect(p4.getByTestId('document-signe')).toBeVisible();
    await expect(p4.getByLabel('Votre réserve')).toBeVisible();
    await parMail.close();
    // Rien ne repart une seconde fois.
    expect(await expedier()).toMatchObject({ traites: 0, envoyes: 0 });
  } finally {
    sql(`update public.parametres set valeur = 'true' where cle = 'mode_test'`);
  }

  // ── Réserves du locataire : dix jours pour compléter l'état des lieux d'entrée ────────
  await expect(page.getByTestId('delai-reserves')).toContainText('dix jours');
  await page.getByTestId('partie-lien').filter({ hasText: 'Marty' }).getByTestId('creer-lien-reserves').click();
  const lienReserves = (await page.getByTestId('lien-reserves').innerText()).trim();
  expect(lienReserves).toMatch(/\/reserves\/[A-Za-z0-9_-]{40,}$/);
  const chezLui = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p3 = await chezLui.newPage();
  await p3.goto('/reserves/' + 'x'.repeat(43));
  await expect(p3.getByText(/Ce lien n’est pas valable/)).toBeVisible();
  await p3.goto(lienReserves);
  await expect(p3.getByTestId('locataire')).toHaveText('M. Hugo ZZREC Marty');
  // Il retrouve d'abord son exemplaire signé.
  await expect(p3.getByTestId('document-signe')).toHaveAttribute('href', /\/storage\/v1\/object\/sign\/edl\/.+\.pdf\?token=/);
  const pieceChoisie = sql(`select nom from public.edl_pieces where edl_id = '${edl}' order by ordre, nom limit 1`);
  await p3.getByLabel('Pièce concernée').selectOption({ label: pieceChoisie });
  await p3.getByTestId('photos-reserve').setInputFiles({ name: 'fissure.png', mimeType: 'image/png', buffer: await p3.screenshot() });
  await expect(p3.getByTestId('photo-reserve')).toHaveCount(1);
  await p3.getByLabel('Votre réserve').fill('Fissure au plafond du garage, côté porte, non relevée.');
  await p3.getByRole('button', { name: 'Déposer cette réserve' }).click();
  await expect(p3.getByText(/Réserve enregistrée/)).toBeVisible();
  await expect(p3.getByTestId('ma-reserve')).toContainText('En attente de réponse');
  await expect(p3.getByTestId('ma-reserve')).toContainText(pieceChoisie);
  await expect.poll(() => p3.getByTestId('ma-reserve').locator('img').first().evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0), { timeout: 10_000 }).toBe(true);
  expect(sql(`select cardinality(photo_paths) || ' ' || (piece_id is not null) from public.edl_complements where edl_id = '${edl}'`)).toBe('1 true');
  // Sans son lien, personne n'écrit dans ce dossier, et lui-même ne peut rien y lire.
  const hors = await p3.evaluate(async ([o, e, cle]) => {
    const depot = await fetch(`/storage/v1/object/edl/${o}/${e}/reserves/${'0'.repeat(64)}/${crypto.randomUUID()}.jpg`, { method: 'POST', headers: { apikey: cle, Authorization: `Bearer ${cle}`, 'Content-Type': 'image/jpeg' }, body: new Blob(['x'], { type: 'image/jpeg' }) });
    return depot.status;
  }, [org, edl, CLE] as const);
  expect(hors).toBeGreaterThanOrEqual(400);

  // Le bailleur la retrouve, y répond, et édite l'annexe.
  await page.reload();
  const reserve = page.getByTestId('reserve');
  await expect(reserve).toContainText('Fissure au plafond du garage');
  await expect(reserve).toContainText(pieceChoisie);
  await expect.poll(() => reserve.getByTestId('photo-reserve').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0), { timeout: 10_000 }).toBe(true);
  await reserve.getByLabel('Votre réponse').fill('Constaté sur place le lendemain.');
  await reserve.getByRole('button', { name: 'Accepter' }).click();
  await expect(reserve.getByText('Acceptée')).toBeVisible();
  const annexe = page.waitForEvent('download');
  await page.getByTestId('annexe-reserves').click();
  const fichierAnnexe = join(dossier, 'annexe.pdf');
  await (await annexe).saveAs(fichierAnnexe);
  const ta = texte(fichierAnnexe);
  for (const attendu of ['Annexe — réserves du locataire', '8 rue de la Signature, 34500 Béziers', 'Fissure au plafond du garage', pieceChoisie, '1 photo jointe par le locataire', 'acceptée — Constaté sur place le lendemain.', empreinteSigne]) expect(ta, attendu).toContain(attendu);
  expect(execFileSync('pdfimages', ['-list', fichierAnnexe], { encoding: 'utf8' }).trim().split('\n').length).toBe(3);
  if (captures) writeFileSync(`${captures}/annexe-reserves.pdf`, execFileSync('cat', [fichierAnnexe]));
  // E-mails de la réserve : le bailleur est prévenu du dépôt, le locataire de la réponse.
  expect(sql(`select string_agg(type, ',' order by cree_le) from public.courriels where edl_id = '${edl}' and envoye_le is null`)).toBe('reserve_deposee,reserve_repondue');
  sql(`update public.parametres set valeur = 'false' where cle = 'mode_test'`);
  try {
    await fetch('http://127.0.0.1:54324/api/v1/messages', { method: 'DELETE' });
    // Dépôt : le compte (de quoi répondre), le bailleur, le locataire (accusé de réception). Réponse : bailleur et locataire.
    expect(await expedier()).toMatchObject({ statut: 'ok', envoyes: 5, echecs: 0 });
    const alerte = (await boite(email))!;
    expect(alerte.sujet).toBe('Réserve à valider — 8 rue de la Signature, 34500 Béziers');
    expect(alerte.Text).toContain('Fissure au plafond du garage');
    expect(alerte.Text).toContain(`/app/edl/${edl}/apercu`);
    const reponse = (await boite('hugo.marty@constatio.test'))!;
    expect(reponse.sujet).toBe('Réserve acceptée — 8 rue de la Signature, 34500 Béziers');
    expect(reponse.Text).toContain('Votre réserve');
    expect(reponse.Text).toContain('acceptée');
    expect(reponse.Text).toContain('Constaté sur place le lendemain.');
    expect((await boite('bailleur.vidal@constatio.test'))!.Text).toContain('La réserve de M. Hugo ZZREC Marty');
    // Fin du délai de dix jours : chaque partie reçoit le bilan.
    await fetch('http://127.0.0.1:54324/api/v1/messages', { method: 'DELETE' });
    sql(`insert into public.courriels (edl_id, type) values ('${edl}', 'delai_reserves_clos')`);
    expect(await expedier()).toMatchObject({ statut: 'ok', envoyes: 2, echecs: 0 });
    const bilan = (await boite('hugo.marty@constatio.test'))!;
    expect(bilan.sujet).toBe('Fin du délai de réserves — 8 rue de la Signature, 34500 Béziers');
    expect(bilan.Text).toContain('1 réserve a été déposée : 1 acceptée');
    expect(bilan.Text).toContain('période de chauffe');
    // Une seule fois par état des lieux.
    expect(() => sql(`insert into public.courriels (edl_id, type) values ('${edl}', 'delai_reserves_clos')`)).toThrow();
  } finally {
    sql(`update public.parametres set valeur = 'true' where cle = 'mode_test'; delete from private.cles_service where nom like 'smtp_%'`);
  }
  // Le locataire lit la décision par son lien.
  await p3.reload();
  await expect(p3.getByTestId('ma-reserve')).toContainText('Acceptée');
  await expect(p3.getByTestId('ma-reserve')).toContainText('Constaté sur place le lendemain.');
  // L'annexe reprend les photos : on attend qu'elles soient arrivées sur la page avant de la demander.
  await expect.poll(() => p3.getByTestId('ma-reserve').locator('img').first().evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0), { timeout: 10_000 }).toBe(true);
  const annexeLocataire = p3.waitForEvent('download');
  await p3.getByTestId('annexe-reserves').click();
  const fichierLocataire = join(dossier, 'annexe-locataire.pdf');
  await (await annexeLocataire).saveAs(fichierLocataire);
  expect(texte(fichierLocataire)).toContain('acceptée — Constaté sur place le lendemain.');
  expect(execFileSync('pdfimages', ['-list', fichierLocataire], { encoding: 'utf8' }).trim().split('\n').length).toBe(3);
  if (captures) await p3.screenshot({ path: `${captures}/31-lien-document-locataire.png`, fullPage: true });

  // Le bailleur renvoie le document : son propre lien ne permet que de consulter, réserves comprises.
  await page.getByTestId('partie-lien').filter({ hasText: 'Vidal' }).getByTestId('creer-lien-reserves').click();
  const lienBailleur = (await page.getByTestId('partie-lien').filter({ hasText: 'Vidal' }).getByTestId('lien-reserves').innerText()).trim();
  await p3.goto(lienBailleur);
  await expect(p3.getByRole('heading', { name: 'Votre état des lieux signé' })).toBeVisible();
  await expect(p3.getByTestId('document-signe')).toBeVisible();
  await expect(p3.getByTestId('ma-reserve')).toContainText('Fissure au plafond du garage');
  await expect(p3.getByLabel('Votre réserve')).toHaveCount(0);
  if (captures) await page.screenshot({ path: `${captures}/30-remettre-document.png`, fullPage: true });
  await chezLui.close();
  expect(sql(`select string_agg(evenement, ',' order by id) from public.edl_journal where edl_id = '${edl}' and evenement like 'reserve%'`)).toBe('reserves_lien_cree,reserve_deposee,reserve_repondue,reserves_lien_cree');

  // ── Retour vers Signabail : l'état des lieux né d'un bail repart vers ce bail ───────────────
  // La signature l'a mis en file ; un faux Signabail, tenu par ce test, reçoit le message.
  expect(sql(`select statut || ' ' || bail_id || ' ' || message_id from public.signabail_envois where edl_id = '${edl}'`)).toBe(`attente bail_zzrec_1 constatio-edl-signe-${edl}`);
  const recus: { signature: string; corps: string }[] = [];
  const fauxSignabail = createServer((q, rep) => {
    let corps = '';
    q.on('data', (d) => { corps += d; });
    q.on('end', () => { recus.push({ signature: String(q.headers['x-partenaire-signature'] ?? ''), corps }); rep.setHeader('Content-Type', 'application/json'); rep.end(JSON.stringify({ statut: JSON.parse(corps).test ? 'ignore' : 'recu' })); });
  });
  await new Promise<void>((ok) => fauxSignabail.listen(54396, '127.0.0.1', ok));
  const SECRET_S = 'ZZRECretour0123456789abcdefghijklmnop';
  const vider = async () => (await fetch('http://127.0.0.1:54321/functions/v1/signabail-envoi', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-releve': sql('select public.cle_releve()') }, body: '{"action":"expedier"}' })).json();
  try {
    expect((await fetch('http://127.0.0.1:54321/functions/v1/signabail-envoi', { method: 'POST', headers: { 'x-releve': 'faux' }, body: '{}' })).status).toBe(401);
    // Sans secret partagé : la file attend, sans consommer d'essai.
    sql(`delete from public.signabail_envois where edl_id <> '${edl}'; delete from private.cles_service where nom = 'signabail_secret'; update public.parametres set valeur = '"http://127.0.0.1:54396/api/constatio/edl"' where cle = 'signabail_reception_url'`);
    expect(await vider()).toMatchObject({ statut: 'ok', en_attente: 1, motif: 'signabail_non_regle' });
    expect(sql(`select tentatives from public.signabail_envois where edl_id = '${edl}'`)).toBe('0');
    // Mode test : le message part marqué « test », Signabail le contrôle et ne range rien.
    sql(`insert into private.cles_service (nom, valeur) values ('signabail_secret', '${SECRET_S}') on conflict (nom) do update set valeur = excluded.valeur`);
    expect(await vider()).toMatchObject({ statut: 'ok', traites: 1, essais: 1, envoyes: 0 });
    const valide = (m: { signature: string; corps: string }) => { const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(m.signature) ?? []; return !!t && createHmac('sha256', SECRET_S).update(`${t}.${m.corps}`).digest('hex') === v1; };
    expect(valide(recus[0])).toBe(true);
    const essai = JSON.parse(recus[0].corps);
    expect(essai).toMatchObject({ id: `constatio-edl-signe-${edl}`, source: 'constatio', type: 'edl.signe', test: true, compte: { id: `ws_zzrec_${edl}` }, bail: { id: 'bail_zzrec_1' }, edl: { id: edl, type: 'entree' } });
    expect(sql(`select statut || ' ' || resultat from public.signabail_envois where edl_id = '${edl}'`)).toBe('envoye ignore');
    // Ni nom, ni adresse, ni e-mail dans le message.
    for (const interdit of ['Marty', 'Vidal', 'rue de la Signature', '@']) expect(recus[0].corps, interdit).not.toContain(interdit);
    // Mode réel : même identifiant, et l'adresse donnée sert bien l'exemplaire signé, à l'empreinte annoncée.
    sql(`update public.parametres set valeur = 'false' where cle = 'mode_test'; update public.signabail_envois set statut = 'attente', resultat = null, termine_le = null, prochain_essai = now() where edl_id = '${edl}'`);
    expect(await vider()).toMatchObject({ traites: 1, envoyes: 1, essais: 0 });
    const reel = JSON.parse(recus[1].corps);
    expect(reel).toMatchObject({ id: `constatio-edl-signe-${edl}`, test: false });
    expect(valide(recus[1])).toBe(true);
    const telecharge = Buffer.from(await (await fetch(reel.document.url)).arrayBuffer());
    expect(telecharge.subarray(0, 5).toString()).toBe('%PDF-');
    const { createHash } = await import('node:crypto');
    expect(createHash('sha256').update(telecharge).digest('hex')).toBe(reel.document.sha256);
    expect(reel.document.sha256).toBe(sql(`select pdf_signe_sha256 from public.edl where id = '${edl}'`));
    expect(sql(`select statut || ' ' || resultat from public.signabail_envois where edl_id = '${edl}'`)).toBe('envoye recu');
    expect(sql(`select count(*) from public.edl_journal where edl_id = '${edl}' and evenement = 'signabail_envoye'`)).toBe('2');
    expect(await vider()).toMatchObject({ traites: 0 });
  } finally {
    sql(`update public.parametres set valeur = 'true' where cle = 'mode_test'; update public.parametres set valeur = '"https://signabail.fr/api/constatio/edl"' where cle = 'signabail_reception_url';
         delete from private.cles_service where nom = 'signabail_secret'; delete from public.signabail_envois where edl_id = '${edl}';`);
    await new Promise<void>((ok) => fauxSignabail.close(() => ok()));
  }
});
