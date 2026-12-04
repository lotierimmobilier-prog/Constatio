-- =============================================================================
-- Constatio — 33 : statistiques de visite des robots et des assistants IA
-- -----------------------------------------------------------------------------
-- Un robot ne lance pas le code des pages : il ne se compte que côté serveur. Le site
-- (visite-robot.php) signale chaque page servie à un robot ; on n'en garde qu'un
-- compteur par jour, par robot et par page — ni adresse IP, ni rien de personnel.
--   * robots_connus  : qui est qui (motif cherché dans la signature du visiteur).
--                      Une ligne à ajouter suffit quand un nouveau robot apparaît.
--   * visites_robots : les compteurs.
--   * visite_robot() : appelée par le site, ouverte à tous (comme la page elle-même) :
--                      elle n'écrit qu'un compteur, borné, et ignore ce qui n'est pas un robot.
--   * admin_robots() : la lecture, réservée à l'administration.
-- =============================================================================

create table public.robots_connus (
  motif     text primary key,
  nom       text not null,
  operateur text not null,
  famille   text not null check (famille in ('ia', 'moteur', 'reseau_social', 'referencement', 'autre')),
  -- Pour une IA : ce qu'elle vient faire.
  usage     text check (usage in ('entrainement', 'recherche', 'a_la_demande')),
  -- Le plus petit l'emporte : les motifs précis avant les motifs larges.
  ordre     integer not null default 100
);
alter table public.robots_connus enable row level security;

insert into public.robots_connus (motif, nom, operateur, famille, usage, ordre) values
  -- Assistants IA
  ('OAI-SearchBot',     'OAI-SearchBot',       'OpenAI',       'ia', 'recherche',    10),
  ('ChatGPT-User',      'ChatGPT-User',        'OpenAI',       'ia', 'a_la_demande', 10),
  ('GPTBot',            'GPTBot',              'OpenAI',       'ia', 'entrainement', 20),
  ('Claude-SearchBot',  'Claude-SearchBot',    'Anthropic',    'ia', 'recherche',    10),
  ('Claude-User',       'Claude-User',         'Anthropic',    'ia', 'a_la_demande', 10),
  ('ClaudeBot',         'ClaudeBot',           'Anthropic',    'ia', 'entrainement', 20),
  ('anthropic-ai',      'anthropic-ai',        'Anthropic',    'ia', 'entrainement', 20),
  ('Perplexity-User',   'Perplexity-User',     'Perplexity',   'ia', 'a_la_demande', 10),
  ('PerplexityBot',     'PerplexityBot',       'Perplexity',   'ia', 'recherche',    20),
  ('MistralAI-User',    'MistralAI-User',      'Mistral AI',   'ia', 'a_la_demande', 10),
  ('Gemini-Deep-Research', 'Gemini Deep Research', 'Google',   'ia', 'a_la_demande', 10),
  ('Google-CloudVertexBot', 'Google-CloudVertexBot', 'Google', 'ia', 'entrainement', 10),
  ('DuckAssistBot',     'DuckAssistBot',       'DuckDuckGo',   'ia', 'a_la_demande', 10),
  ('meta-externalfetcher', 'Meta-ExternalFetcher', 'Meta',     'ia', 'a_la_demande', 10),
  ('meta-externalagent', 'Meta-ExternalAgent', 'Meta',         'ia', 'entrainement', 10),
  ('cohere-training-data-crawler', 'Cohere (entraînement)', 'Cohere', 'ia', 'entrainement', 10),
  ('cohere-ai',         'cohere-ai',           'Cohere',       'ia', 'a_la_demande', 20),
  ('Bytespider',        'Bytespider',          'ByteDance',    'ia', 'entrainement', 20),
  ('CCBot',             'CCBot',               'Common Crawl', 'ia', 'entrainement', 20),
  ('Amazonbot',         'Amazonbot',           'Amazon',       'ia', 'entrainement', 20),
  ('Diffbot',           'Diffbot',             'Diffbot',      'ia', 'entrainement', 20),
  ('AI2Bot',            'AI2Bot',              'Allen Institute', 'ia', 'entrainement', 20),
  ('PanguBot',          'PanguBot',            'Huawei',       'ia', 'entrainement', 20),
  ('YouBot',            'YouBot',              'You.com',      'ia', 'recherche',    20),
  ('omgili',            'Omgili',              'Webz.io',      'ia', 'entrainement', 20),
  -- Moteurs de recherche
  ('Google-InspectionTool', 'Google (outil d’inspection)', 'Google', 'moteur', null, 10),
  ('AdsBot-Google',     'AdsBot-Google',       'Google',       'autre',  null, 10),
  ('GoogleOther',       'GoogleOther',         'Google',       'autre',  null, 10),
  ('Googlebot',         'Googlebot',           'Google',       'moteur', null, 30),
  ('BingPreview',       'BingPreview',         'Microsoft',    'moteur', null, 20),
  ('bingbot',           'Bingbot',             'Microsoft',    'moteur', null, 30),
  ('Applebot',          'Applebot',            'Apple',        'moteur', null, 30),
  ('DuckDuckBot',       'DuckDuckBot',         'DuckDuckGo',   'moteur', null, 30),
  ('YandexBot',         'YandexBot',           'Yandex',       'moteur', null, 30),
  ('Baiduspider',       'Baiduspider',         'Baidu',        'moteur', null, 30),
  ('Qwant',             'Qwant',               'Qwant',        'moteur', null, 30),
  ('SeznamBot',         'SeznamBot',           'Seznam',       'moteur', null, 30),
  ('PetalBot',          'PetalBot',            'Huawei',       'moteur', null, 30),
  ('Sogou',             'Sogou',               'Sogou',        'moteur', null, 30),
  ('MojeekBot',         'MojeekBot',           'Mojeek',       'moteur', null, 30),
  ('Slurp',             'Yahoo Slurp',         'Yahoo',        'moteur', null, 30),
  -- Aperçus de liens (messageries, réseaux sociaux)
  ('facebookexternalhit', 'Facebook (aperçu de lien)', 'Meta', 'reseau_social', null, 30),
  ('Facebot',           'Facebot',             'Meta',         'reseau_social', null, 30),
  ('WhatsApp',          'WhatsApp (aperçu de lien)', 'Meta',   'reseau_social', null, 30),
  ('Twitterbot',        'Twitterbot',          'X',            'reseau_social', null, 30),
  ('LinkedInBot',       'LinkedInBot',         'LinkedIn',     'reseau_social', null, 30),
  ('TelegramBot',       'TelegramBot',         'Telegram',     'reseau_social', null, 30),
  ('Slackbot',          'Slackbot',            'Slack',        'reseau_social', null, 30),
  ('Discordbot',        'Discordbot',          'Discord',      'reseau_social', null, 30),
  ('Pinterestbot',      'Pinterestbot',        'Pinterest',    'reseau_social', null, 30),
  ('redditbot',         'redditbot',           'Reddit',       'reseau_social', null, 30),
  -- Outils de référencement
  ('AhrefsBot',         'AhrefsBot',           'Ahrefs',       'referencement', null, 30),
  ('SemrushBot',        'SemrushBot',          'Semrush',      'referencement', null, 30),
  ('SiteAuditBot',      'SiteAuditBot',        'Semrush',      'referencement', null, 30),
  ('MJ12bot',           'MJ12bot',             'Majestic',     'referencement', null, 30),
  ('DotBot',            'DotBot',              'Moz',          'referencement', null, 30),
  ('rogerbot',          'rogerbot',            'Moz',          'referencement', null, 30),
  ('DataForSeoBot',     'DataForSeoBot',       'DataForSEO',   'referencement', null, 30),
  ('BLEXBot',           'BLEXBot',             'WebMeUp',      'referencement', null, 30),
  ('serpstatbot',       'serpstatbot',         'Serpstat',     'referencement', null, 30),
  ('Barkrowler',        'Barkrowler',          'Babbar',       'referencement', null, 30),
  ('Screaming Frog',    'Screaming Frog',      'Screaming Frog', 'referencement', null, 30),
  -- Surveillance et outils
  ('UptimeRobot',       'UptimeRobot',         'UptimeRobot',  'autre', null, 30),
  ('Pingdom',           'Pingdom',             'Pingdom',      'autre', null, 30),
  ('Chrome-Lighthouse', 'Lighthouse',          'Google',       'autre', null, 30),
  ('HeadlessChrome',    'Navigateur automatisé', '—',          'autre', null, 40),
  ('python-requests',   'Script (Python)',     '—',            'autre', null, 40),
  ('Scrapy',            'Script (Scrapy)',     '—',            'autre', null, 40),
  ('Go-http-client',    'Script (Go)',         '—',            'autre', null, 40),
  ('node-fetch',        'Script (Node)',       '—',            'autre', null, 40),
  ('axios',             'Script (Node)',       '—',            'autre', null, 40),
  ('curl/',             'Script (curl)',       '—',            'autre', null, 40);

create table public.visites_robots (
  jour      date    not null,
  robot     text    not null,
  operateur text    not null,
  famille   text    not null,
  usage     text,
  chemin    text    not null,
  nombre    integer not null default 0,
  primary key (jour, robot, chemin)
);
create index visites_robots_jour on public.visites_robots (jour);
alter table public.visites_robots enable row level security;
-- Aucune règle : ces deux tables ne se lisent et ne s'écrivent que par les fonctions ci-dessous.

/** Qui est ce visiteur ? Rien si ce n'est pas un robot. */
create function private.reconnaitre_robot(p_agent text) returns public.robots_connus
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select r from public.robots_connus r where position(lower(r.motif) in lower(p_agent)) > 0 order by r.ordre, length(r.motif) desc limit 1),
    case when p_agent ~* '(bot|crawl|spider|slurp|scrap|fetch)' then row('', 'Robot non répertorié', '—', 'autre', null, 999)::public.robots_connus end)
$$;

/** Le site signale une page servie à un robot. N'écrit qu'un compteur du jour. */
create function public.visite_robot(p_agent text, p_chemin text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.robots_connus;
  v_chemin text := left(split_part(split_part(coalesce(p_chemin, ''), '?', 1), '#', 1), 160);
  v_jour date := (now() at time zone 'Europe/Paris')::date;
begin
  if p_agent is null or length(p_agent) > 600 or v_chemin !~ '^/[[:alnum:]/._~%-]*$' then return; end if;
  r := private.reconnaitre_robot(p_agent);
  if r.nom is null then return; end if;
  -- Garde-fou : passé 3 000 pages différentes dans la journée, le détail s'arrête, le compte continue.
  if not exists (select 1 from public.visites_robots where jour = v_jour and robot = r.nom and chemin = v_chemin)
     and (select count(*) from public.visites_robots where jour = v_jour) >= 3000 then
    v_chemin := '(autres pages)';
  end if;
  insert into public.visites_robots (jour, robot, operateur, famille, usage, chemin, nombre)
  values (v_jour, r.nom, r.operateur, r.famille, r.usage, v_chemin, 1)
  on conflict (jour, robot, chemin) do update set nombre = public.visites_robots.nombre + 1;
end $$;
revoke all on function public.visite_robot(text, text) from public;
grant execute on function public.visite_robot(text, text) to anon, authenticated;
revoke all on function private.reconnaitre_robot(text) from public;

/** Les statistiques d'une période : 7, 30, 90 ou 365 jours, aujourd'hui compris. */
create function public.admin_robots(p_jours integer default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  n integer := case when p_jours in (7, 30, 90, 365) then p_jours else 30 end;
  v_fin date := (now() at time zone 'Europe/Paris')::date;
  v_debut date := v_fin - (n - 1);
begin
  perform private.exiger_admin();
  return jsonb_build_object(
    'jours', n, 'debut', v_debut, 'fin', v_fin,
    'depuis', (select min(jour) from public.visites_robots),
    'total', (select coalesce(sum(nombre), 0) from public.visites_robots where jour between v_debut and v_fin),
    'precedent', (select coalesce(sum(nombre), 0) from public.visites_robots where jour between v_debut - n and v_debut - 1),
    'familles', (select coalesce(jsonb_object_agg(famille, t), '{}') from (select famille, sum(nombre) t from public.visites_robots where jour between v_debut and v_fin group by famille) f),
    'familles_precedent', (select coalesce(jsonb_object_agg(famille, t), '{}') from (select famille, sum(nombre) t from public.visites_robots where jour between v_debut - n and v_debut - 1 group by famille) f),
    'usages', (select coalesce(jsonb_object_agg(usage, t), '{}') from (select coalesce(usage, 'autre') usage, sum(nombre) t from public.visites_robots where jour between v_debut and v_fin and famille = 'ia' group by 1) u),
    'robots', (select coalesce(jsonb_agg(to_jsonb(x) order by x.visites desc, x.robot), '[]') from (
        select robot, min(operateur) operateur, min(famille) famille, min(usage) usage, sum(nombre) visites, count(distinct chemin) pages, max(jour) dernier
        from public.visites_robots where jour between v_debut and v_fin group by robot) x),
    'operateurs_ia', (select coalesce(jsonb_agg(to_jsonb(x) order by x.visites desc, x.operateur), '[]') from (
        select operateur, sum(nombre) visites, count(distinct robot) robots from public.visites_robots where jour between v_debut and v_fin and famille = 'ia' group by operateur) x),
    'par_jour', (select coalesce(jsonb_agg(jsonb_build_object('jour', jour, 'famille', famille, 'n', t) order by jour, famille), '[]') from (
        select jour, famille, sum(nombre) t from public.visites_robots where jour between v_debut and v_fin group by jour, famille) j),
    'pages_ia', (select coalesce(jsonb_agg(to_jsonb(x) order by x.visites desc, x.chemin), '[]') from (
        select chemin, sum(nombre) visites, count(distinct robot) robots from public.visites_robots where jour between v_debut and v_fin and famille = 'ia' group by chemin order by 2 desc limit 15) x),
    'pages', (select coalesce(jsonb_agg(to_jsonb(x) order by x.visites desc, x.chemin), '[]') from (
        select chemin, sum(nombre) visites, count(distinct robot) robots from public.visites_robots where jour between v_debut and v_fin group by chemin order by 2 desc limit 15) x));
end $$;
revoke all on function public.admin_robots(integer) from public, anon;
grant execute on function public.admin_robots(integer) to authenticated;
