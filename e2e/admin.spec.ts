import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';

const BASE = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const sql = (requete: string) => execFileSync('psql', [BASE, '-At', '-v', 'ON_ERROR_STOP=1', '-c', requete], { encoding: 'utf8' }).trim();
const marque = Date.now();
const client = `zzrec-client-${marque}@constatio.test`;
const admin = `zzrec-admin-${marque}@constatio.test`;
const MDP = 'zzrec-motdepasse-1';
const captures = process.env.CAPTURES;
const photo = async (page: Page, nom: string) => { if (captures) await page.screenshot({ path: `${captures}/${nom}.png`, fullPage: true }); };

async function inscrire(page: Page, email: string, nom: string) {
  await page.goto('/inscription');
  await page.getByLabel('Nom', { exact: true }).fill(nom);
  await page.getByLabel('Adresse e-mail').fill(email);
  await page.getByLabel('Mot de passe').fill(MDP);
  await page.getByLabel(/J’accepte/).check();
  await page.getByRole('button', { name: 'Créer mon compte' }).click();
  await expect(page).toHaveURL(/\/app$/);
}

test.describe.configure({ mode: 'serial' });
// Quoi qu'il arrive dans ce fichier, la pile de test repart en mode test et au tarif d'origine.
test.afterAll(() => { sql(`update public.parametres set valeur = 'true' where cle = 'mode_test'; update public.tarifs set montant_cents = 1490 where code = 'edl_unite'`); });

test('un client n’entre pas dans l’administration', async ({ page }) => {
  await inscrire(page, client, `ZZREC Client ${marque}`);
  await page.goto('/app/compte');
  await expect(page.getByRole('link', { name: /administration/ })).toHaveCount(0);
  await page.goto('/admin');
  await expect(page.getByRole('alert')).toHaveText('Cette partie du site est réservée aux administrateurs de Constatio.');
  await page.goto('/admin/comptes');
  await expect(page.getByRole('alert')).toContainText('réservée aux administrateurs');
  await expect(page.getByRole('table')).toHaveCount(0);
});

test('le super administrateur suit les comptes, offre des crédits, règle les tarifs et le mode test', async ({ page, browser }) => {
  await inscrire(page, admin, `ZZREC Admin ${marque}`);
  // Désignation au déploiement, par le serveur : aucune adresse n'est écrite dans le code.
  sql(`select public.admin_designer('${admin}', 'superadmin')`);
  await page.goto('/app/compte');
  await page.getByRole('link', { name: 'Ouvrir l’administration de Constatio' }).click();

  await expect(page.getByRole('heading', { name: 'Tableau de bord' })).toBeVisible();
  await expect(page.getByTestId('chiffres')).toContainText('Crédits en circulation');
  await expect(page.getByRole('status').filter({ hasText: 'Mode test actif' })).toBeVisible();
  await photo(page, '20-admin-tableau');

  // Comptes : recherche par adresse, puis geste commercial.
  await page.getByRole('link', { name: 'Comptes', exact: true }).click();
  await page.getByLabel('Rechercher par nom ou adresse e-mail').fill(client);
  await page.getByRole('button', { name: 'Chercher' }).click();
  await expect(page.getByRole('row')).toHaveCount(2); // l'en-tête et le compte trouvé
  await page.getByRole('link', { name: `ZZREC Client ${marque}` }).click();
  await expect(page.getByText(client)).toBeVisible();
  await page.getByRole('button', { name: 'Offrir' }).click();
  await expect(page.getByRole('alert')).toHaveText('Indiquez le motif du geste commercial.');
  await page.getByLabel('Nombre').fill('3');
  await page.getByLabel('Motif').fill('Geste après un incident de recette');
  await page.getByRole('button', { name: 'Offrir' }).click();
  await expect(page.getByRole('status')).toHaveText('3 crédits offerts, valables 24 mois.');
  await expect(page.getByText('3 / 3 · Geste commercial')).toBeVisible();
  await photo(page, '21-admin-compte');

  // Le client voit ses crédits.
  const autre = await browser.newContext();
  const p2 = await autre.newPage();
  await p2.goto('http://127.0.0.1:5173/connexion');
  await p2.getByLabel('Adresse e-mail').fill(client);
  await p2.getByLabel('Mot de passe').fill(MDP);
  await p2.getByRole('button', { name: 'Se connecter', exact: true }).click();
  await expect(p2.getByTestId('credits')).toHaveText('3 crédits');
  await autre.close();

  // Retrait du reste, confirmé en deux temps.
  await page.getByRole('button', { name: 'Retirer le reste' }).click();
  await page.getByRole('button', { name: 'Confirmer le retrait de 3 crédits' }).click();
  await expect(page.getByText('0 / 3 · Geste commercial')).toBeVisible();

  // Tarifs : une saisie invalide est expliquée, une modification est enregistrée.
  await page.getByRole('link', { name: 'Tarifs', exact: true }).click();
  const unite = page.getByTestId('tarif-edl_unite');
  await expect(unite.getByLabel('Prix TTC')).toHaveValue('14,90');
  await expect(unite.getByRole('button', { name: 'Enregistrer' })).toBeDisabled(); // rien n'a changé
  await unite.getByLabel('Prix TTC').fill('12,90');
  await unite.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'enregistré' })).toContainText('12,90');
  expect(sql(`select montant_cents from public.tarifs where code = 'edl_unite'`)).toBe('1290');
  await photo(page, '22-admin-tarifs');

  // Signabail et journal.
  await page.getByRole('link', { name: 'Signabail', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Messages reçus de Signabail' })).toBeVisible();
  await page.getByRole('link', { name: 'Journal', exact: true }).click();
  // Le journal garde aussi les passages précédents : on regarde la ligne la plus récente.
  await expect(page.getByText('3 crédits · motif : Geste après un incident de recette').first()).toBeVisible();
  await expect(page.getByText(/edl_unite : 14,90\s€ → 12,90\s€/).first()).toBeVisible();
  await expect(page.locator('ol').getByText(admin).first()).toBeVisible(); // l'auteur de chaque action
  await photo(page, '23-admin-journal');

  // Réglages : couper le mode test demande de taper le mot, et se réactive d'un geste.
  await page.getByRole('link', { name: 'Réglages', exact: true }).click();
  const couper = page.getByRole('button', { name: 'Couper le mode test' });
  await expect(couper).toBeDisabled();
  await page.getByLabel(/tapez PRODUCTION/).fill('PRODUCTION');
  await couper.click();
  await expect(page.getByRole('status').filter({ hasText: 'Le service est en production.' })).toBeVisible();
  expect(sql(`select valeur from public.parametres where cle = 'mode_test'`)).toBe('false');
  await page.getByRole('button', { name: 'Réactiver le mode test' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Mode test réactivé' })).toBeVisible();
  expect(sql(`select valeur from public.parametres where cle = 'mode_test'`)).toBe('true');

  // Clés Stripe : collées ici, jamais réaffichées ; une clé du mauvais monde est refusée.
  const cleTest = page.getByTestId('cle-stripe_cle_test');
  await cleTest.getByLabel('Clé secrète de test').fill('sk_live_abcdefghijklmnop0000');
  await cleTest.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'n\'a pas la forme attendue' })).toBeVisible();
  // La liste des clés se recharge après un refus : on ressaisit tant que la clé n'est pas enregistrée.
  await expect(async () => {
    await cleTest.getByLabel('Clé secrète de test').fill('sk_test_abcdefghijklmnop4242');
    await cleTest.getByRole('button', { name: 'Enregistrer' }).click({ timeout: 2000 });
    await expect(cleTest.getByText(/se termine par 4242/)).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 20_000 });
  await expect(cleTest.getByLabel('Clé secrète de test')).toHaveValue('');
  expect(await page.content()).not.toContain('abcdefghijklmnop');
  expect(sql(`select public.cles_stripe() ->> 'cle'`)).toBe('sk_test_abcdefghijklmnop4242');
  await expect(page.getByTestId('adresse-webhook')).toHaveText(/\/functions\/v1\/webhook-stripe$/);
  await cleTest.getByRole('button', { name: 'Effacer' }).click();
  await expect(cleTest.getByText('Non renseignée')).toBeVisible();

  // Administrateurs : nommer le client, puis lui retirer le rôle.
  await page.getByLabel('Adresse du compte à nommer').fill(client);
  await page.getByRole('button', { name: 'Nommer' }).click();
  await expect(page.getByText(`${client} · administrateur`)).toBeVisible();
  await photo(page, '24-admin-reglages');
  await page.getByRole('listitem').filter({ hasText: client }).getByRole('button', { name: 'Retirer' }).click();
  await expect(page.getByText(`${client} · administrateur`)).toHaveCount(0);
  expect(sql(`select count(*) from public.administrateurs a join auth.users u on u.id = a.user_id where u.email = '${client}'`)).toBe('0');
});

test('robots et IA : visites comptées, quatre périodes, détail par robot', async ({ page }) => {
  // Comme le site le fait pour chaque page servie à un robot (appel public, sans compte)…
  const visite = (agent: string, chemin: string, fois = 1) => { for (let i = 0; i < fois; i++) sql(`set role anon; select public.visite_robot('${agent}', '${chemin}')`); };
  sql('delete from public.visites_robots');
  visite('Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)', '/', 3);
  visite('Mozilla/5.0 (compatible; ChatGPT-User/1.0; +https://openai.com/bot)', '/guides/', 2);
  visite('Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)', '/guides/', 1);
  visite('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', '/', 4);
  visite('WhatsApp/2.23', '/signer/abc', 1);
  // …une personne n'est pas comptée.
  visite('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1', '/', 1);
  // Des visites plus anciennes, pour les grandes périodes.
  sql(`insert into public.visites_robots (jour, robot, operateur, famille, usage, chemin, nombre) values
        (current_date - 20, 'PerplexityBot', 'Perplexity', 'ia', 'recherche', '/cgv/', 6),
        (current_date - 60, 'Googlebot', 'Google', 'moteur', null, '/', 10),
        (current_date - 200, 'Bingbot', 'Microsoft', 'moteur', null, '/', 30)`);

  await page.goto('/connexion');
  await page.getByLabel('Adresse e-mail').fill(admin);
  await page.getByLabel('Mot de passe').fill(MDP);
  await page.getByRole('button', { name: 'Se connecter', exact: true }).click();
  await expect(page).toHaveURL(/\/(app|admin)/);
  await page.goto('/admin');
  await page.getByRole('link', { name: 'Robots et IA' }).click();
  const chiffres = page.getByTestId('robots-chiffres');
  const total = chiffres.locator('div').filter({ hasText: 'Toutes visites de robots' }).locator('dd').first();

  // 30 jours par défaut : 11 d'aujourd'hui + 6 d'il y a vingt jours.
  await expect(total).toHaveText('17');
  await expect(chiffres.locator('div').filter({ hasText: 'Assistants IA' }).locator('dd').first()).toHaveText('12');
  await expect(page.getByTestId('robots-usages')).toContainText('À la demande d’un utilisateur');
  await expect(page.getByTestId('robots-operateurs')).toContainText('OpenAI');
  await expect(page.getByTestId('robots-operateurs')).toContainText('Perplexity');
  const table = page.getByTestId('robots-table');
  await expect(table.getByRole('row').filter({ hasText: 'GPTBot' })).toContainText('OpenAI');
  await expect(table.getByRole('row').filter({ hasText: 'ChatGPT-User' })).toContainText('à la demande');
  await expect(table.getByRole('row').filter({ hasText: 'WhatsApp' })).toContainText('Aperçus');
  await expect(page.getByText('Pages les plus lues par les IA')).toBeVisible();
  // Le détail d'une barre s'affiche quand on la désigne.
  await page.getByTestId('robots-graphique').getByRole('button').last().click();
  await expect(page.getByTestId('robots-detail')).toContainText('11 visites');
  await photo(page, '25-admin-robots');

  await page.getByTestId('periode-7').click();
  await expect(total).toHaveText('11');
  await page.getByTestId('periode-90').click();
  await expect(total).toHaveText('27');
  await expect(page.getByRole('heading', { name: 'Visites par semaine' })).toBeVisible();
  await page.getByTestId('periode-365').click();
  await expect(total).toHaveText('57');
  await expect(page.getByRole('heading', { name: 'Visites par mois' })).toBeVisible();
  await expect(table.getByRole('row').filter({ hasText: 'Bingbot' })).toContainText('30');
  // Rien ne dépasse sur un téléphone.
  await page.setViewportSize({ width: 375, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  sql('delete from public.visites_robots');
});

test('tableau de bord : chiffre d’affaires, paniers en cours, états des lieux offerts avec Signabail', async ({ page }) => {
  const org = sql(`select m.organisation_id from public.organisation_membres m join auth.users u on u.id = m.user_id where u.email = '${client}'`);
  const evt = (id: string, type: string, reel: boolean, objet: object) =>
    sql(`insert into public.webhook_evenements (source, evenement_id, type, payload, traite_le) values ('stripe', '${id}', '${type}', '${JSON.stringify({ id, type, livemode: reel, data: { object: objet } })}'::jsonb, now())`);
  // Deux ventes réelles, un paiement d'essai, un panier ouvert il y a une heure, un crédit offert par Signabail.
  evt(`evt_a_${marque}`, 'checkout.session.completed', true, { id: `cs_a_${marque}`, mode: 'payment', payment_status: 'paid', amount_total: 990, metadata: { tarif_code: 'edl_unite' } });
  evt(`evt_b_${marque}`, 'invoice.paid', true, { id: `in_b_${marque}`, billing_reason: 'subscription_create', amount_paid: 2990, subscription_details: { metadata: { tarif_code: 'premium_pro' } } });
  evt(`evt_c_${marque}`, 'checkout.session.completed', false, { id: `cs_c_${marque}`, mode: 'payment', payment_status: 'paid', amount_total: 1490, metadata: { tarif_code: 'pack_entree_sortie' } });
  sql(`insert into public.paniers (organisation_id, tarif_code, montant_cents, session_id, created_at) values ('${org}', 'pack_5', 3490, 'cs_p_${marque}', now() - interval '1 hour');
       insert into public.credit_lots (organisation_id, origine, quantite, restant, expire_le, reference) values ('${org}', 'signabail', 1, 1, now() + interval '2 years', 'zzrec-bail-${marque}')`);

  await page.goto('/connexion');
  await page.getByLabel('Adresse e-mail').fill(admin);
  await page.getByLabel('Mot de passe').fill(MDP);
  await page.getByRole('button', { name: 'Se connecter', exact: true }).click();
  await expect(page).toHaveURL(/\/(app|admin)/);
  await page.goto('/admin');

  const ca = page.getByTestId('chiffre-affaires');
  await expect(ca.locator('div').filter({ hasText: 'Depuis l’ouverture' }).locator('dd').first()).toContainText('39,80');
  await expect(ca.locator('div').filter({ hasText: 'Depuis l’ouverture' })).toContainText('2 ventes');
  await expect(page.getByTestId('ca-par-offre')).toContainText('Premium Pro');
  await expect(page.getByText(/1 paiement d’essai \(14,90/)).toBeVisible();
  const paniers = page.getByTestId('paniers');
  await expect(paniers.getByRole('listitem')).toHaveCount(1);
  await expect(paniers).toContainText(`ZZREC Client ${marque}`);
  await expect(paniers).toContainText('34,90');
  const offerts = page.getByTestId('offerts-signabail');
  await expect(offerts.locator('div').filter({ hasText: 'Restant à utiliser' }).locator('dd').first()).not.toHaveText('0');
  await photo(page, '26-admin-ventes');

  // Le panier payé disparaît des paniers en cours et rejoint le chiffre d'affaires.
  evt(`evt_d_${marque}`, 'checkout.session.completed', true, { id: `cs_p_${marque}`, mode: 'payment', payment_status: 'paid', amount_total: 3490, metadata: { tarif_code: 'pack_5' } });
  await page.reload();
  await expect(page.getByTestId('paniers')).toContainText('Aucun client n’est en train de payer.');
  await expect(page.getByTestId('chiffre-affaires').locator('div').filter({ hasText: 'Depuis l’ouverture' }).locator('dd').first()).toContainText('74,70');
  await page.setViewportSize({ width: 375, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  sql(`delete from public.webhook_evenements where evenement_id like 'evt_%_${marque}'; delete from public.paniers where session_id = 'cs_p_${marque}'; delete from public.credit_lots where reference = 'zzrec-bail-${marque}'`);
});
