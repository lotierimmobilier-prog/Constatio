// Le script qui sert une page à un robot puis la compte (public/visite-robot.php), essayé pour de bon :
// un vrai PHP, un faux service de comptage. Sauté si PHP n'est pas installé.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const php = (() => { try { execFileSync('php', ['-v'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const GPT = 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)';

describe.skipIf(!php)('page servie à un robot, puis comptée', () => {
  const racine = mkdtempSync(join(tmpdir(), 'robots-'));
  const recus: { url: string; cle: string; corps: { p_agent: string; p_chemin: string } }[] = [];
  let compteur: Server, serveur: ChildProcess, base = '';
  const lire = (chemin: string, o: RequestInit = {}) => fetch(base + chemin, { redirect: 'manual', ...o, headers: { 'User-Agent': GPT, ...(o.headers ?? {}) } });
  const attendre = async (n: number) => { for (let i = 0; i < 60 && recus.length < n; i++) await new Promise((r) => setTimeout(r, 50)); };

  beforeAll(async () => {
    writeFileSync(join(racine, 'index.html'), '<h1>Accueil</h1>');
    writeFileSync(join(racine, 'robots.txt'), 'User-agent: *');
    writeFileSync(join(racine, 'logo.png'), 'PNG');
    mkdirSync(join(racine, 'guides', 'etat-des-lieux'), { recursive: true });
    writeFileSync(join(racine, 'guides', 'etat-des-lieux', 'index.html'), '<h1>Guide</h1>');
    writeFileSync(join(racine, 'visite-robot.php'), readFileSync('public/visite-robot.php'));
    compteur = createServer((q, rep) => {
      let corps = '';
      q.on('data', (d) => { corps += d; });
      q.on('end', () => { recus.push({ url: q.url ?? '', cle: String(q.headers.apikey), corps: JSON.parse(corps) }); rep.statusCode = 204; rep.end(); });
    });
    await new Promise<void>((ok) => compteur.listen(0, '127.0.0.1', ok));
    writeFileSync(join(racine, 'visite-robot.conf.php'), `<?php\nreturn ['url' => 'http://127.0.0.1:${(compteur.address() as AddressInfo).port}/rest/v1', 'cle' => 'cle-publique'];\n`);
    const port = 20000 + Math.floor(Math.random() * 20000);
    base = `http://127.0.0.1:${port}`;
    // Toute requête passe par le script, comme le fait .htaccess pour un robot.
    serveur = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', racine, join(racine, 'visite-robot.php')], { stdio: 'ignore' });
    for (let i = 0; i < 80; i++) { try { await fetch(base + '/robots.txt'); break; } catch { await new Promise((r) => setTimeout(r, 50)); } }
    await attendre(1);
    recus.length = 0;
  });
  afterAll(() => { serveur?.kill(); compteur?.close(); });

  it('sert la page telle quelle, puis la signale avec la signature du robot', async () => {
    const r = await lire('/guides/etat-des-lieux/?utm_source=x');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await r.text()).toBe('<h1>Guide</h1>');
    await attendre(1);
    expect(recus).toHaveLength(1);
    expect(recus[0]).toMatchObject({ url: '/rest/v1/rpc/visite_robot', cle: 'cle-publique', corps: { p_agent: GPT, p_chemin: '/guides/etat-des-lieux/' } });
  });

  it('sert l’accueil pour une adresse de l’application, et robots.txt en texte', async () => {
    recus.length = 0;
    expect(await (await lire('/app/edl/123')).text()).toBe('<h1>Accueil</h1>');
    const robots = await lire('/robots.txt');
    expect(robots.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await robots.text()).toBe('User-agent: *');
    await attendre(2);
    expect(recus.map((x) => x.corps.p_chemin).sort()).toEqual(['/app/edl/123', '/robots.txt']);
  });

  it('redirige un dossier sans barre finale, comme le serveur', async () => {
    const r = await lire('/guides/etat-des-lieux');
    expect(r.status).toBe(301);
    expect(r.headers.get('location')).toBe('/guides/etat-des-lieux/');
  });

  it('ne livre ni son réglage, ni un fichier hors du site, et ne compte pas une image', async () => {
    recus.length = 0;
    for (const chemin of ['/visite-robot.conf.php', '/visite-robot.php', '/..%2f..%2fetc/passwd', '/%2e%2e/%2e%2e/etc/passwd']) {
      const texte = await (await lire(chemin)).text();
      expect(texte, chemin).toBe('<h1>Accueil</h1>');
    }
    expect(await (await lire('/logo.png')).text()).toBe('PNG');
    await attendre(4);
    await new Promise((r) => setTimeout(r, 200));
    expect(recus.map((x) => x.corps.p_chemin)).not.toContain('/logo.png');
  });

  it('sert la page même si le comptage est en panne', async () => {
    await new Promise<void>((ok) => compteur.close(() => ok()));
    const r = await lire('/');
    expect(r.status).toBe(200);
    expect(await r.text()).toBe('<h1>Accueil</h1>');
  });
});
