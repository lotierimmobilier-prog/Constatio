-- Constatio : mise à jour de la base n° 27 (l'état des lieux signé repart vers Signabail).
begin;
-- =============================================================================
-- Constatio — 27 : l'état des lieux signé repart vers Signabail
-- -----------------------------------------------------------------------------
-- Sens Constatio → Signabail (message « edl.signe », docs/03-echanges-signabail.html, liaison n° 4).
-- Quand un état des lieux né d'un bail Signabail devient « signé », son exemplaire signé est proposé
-- à Signabail, qui le rattache au bail dans l'espace du bailleur.
--   * Concerné : un état des lieux qui porte l'identifiant du bail (créé à partir du bail), ou une
--     sortie repartie d'une telle entrée ; et seulement si le compte est relié à Signabail.
--   * Le message ne porte pas le PDF : il donne une adresse de téléchargement temporaire (7 jours)
--     et l'empreinte du document, que Signabail vérifie.
--   * Même secret partagé que dans l'autre sens (« signabail_secret », saisi dans l'administration) :
--     tant qu'il manque, tout est inerte. L'adresse de réception a une valeur par défaut.
--   * Même mécanique que les autres envois : une file, un essai toutes les quinze minutes.
--   * En mode test, le message part marqué « test » : Signabail le contrôle et ne range rien.
-- =============================================================================

-- Adresse de réception chez Signabail (pas un secret : un réglage).
insert into public.parametres (cle, valeur) values ('signabail_reception_url', '"https://signabail.fr/api/constatio/edl"') on conflict (cle) do nothing;

/** Pour la fonction serveur : où envoyer, avec quel secret. */
create function public.cles_signabail_retour() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'mode_test', coalesce((select (valeur)::text <> 'false' from public.parametres where cle = 'mode_test'), true),
    'url', (select valeur #>> '{}' from public.parametres where cle = 'signabail_reception_url'),
    'secret', (select valeur from private.cles_service where nom = 'signabail_secret'))
$$;
revoke all on function public.cles_signabail_retour() from public, anon, authenticated;
grant execute on function public.cles_signabail_retour() to service_role;

/** Le super administrateur change l'adresse de réception de Signabail (https, ou boucle locale pour un banc d'essai). */
create function public.admin_signabail_adresse(p_url text) returns text
language plpgsql security definer set search_path = '' as $$
declare v text := regexp_replace(btrim(coalesce(p_url, '')), '/+$', '');
begin
  perform private.exiger_admin(true);
  if v !~ '^https://[A-Za-z0-9.-]+(:[0-9]{2,5})?(/[A-Za-z0-9/_-]*)?$' and v !~ '^http://(localhost|127\.0\.0\.1)(:[0-9]{2,5})?(/[A-Za-z0-9/_-]*)?$' then
    raise exception 'L''adresse doit commencer par https:// et ne contenir ni espace ni paramètre.' using errcode = 'P0001';
  end if;
  insert into public.parametres (cle, valeur) values ('signabail_reception_url', to_jsonb(v))
  on conflict (cle) do update set valeur = excluded.valeur;
  perform private.journal_admin('signabail.adresse', 'signabail_reception_url', jsonb_build_object('adresse', v));
  return v;
end $$;
revoke execute on function public.admin_signabail_adresse(text) from public, anon;
grant execute on function public.admin_signabail_adresse(text) to authenticated;

-- ── File et historique des envois ──────────────────────────────────────────────────────────────
create table public.signabail_envois (
  id              uuid primary key default gen_random_uuid(),
  edl_id          uuid not null references public.edl (id) on delete cascade,
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  compte_id       text not null,               -- le compte Signabail relié, au moment de la signature
  bail_id         text not null,               -- le bail Signabail auquel rattacher le document
  message_id      text not null unique,        -- « constatio-edl-signe-<edl> » : un seul message par état des lieux
  statut          text not null default 'attente' check (statut in ('attente', 'envoye', 'abandonne')),
  resultat        text check (resultat in ('recu', 'deja', 'refuse', 'ignore')),
  cree_le         timestamptz not null default now(),
  prochain_essai  timestamptz not null default now(),
  tentatives      smallint not null default 0,
  echecs          smallint not null default 0,
  termine_le      timestamptz,
  note            text
);
create index signabail_envois_attente_idx on public.signabail_envois (prochain_essai) where statut = 'attente';
alter table public.signabail_envois enable row level security;
revoke all on public.signabail_envois from public, anon, authenticated;
grant select, update on public.signabail_envois to service_role;

/** Demande à la fonction « signabail-envoi » de vider la file. Sans adresse des fonctions ou sans pg_net : rien (la tâche planifiée repassera). */
create function private.expedier_signabail() returns void
language plpgsql security definer set search_path = '' as $$
declare v_url text := (select valeur #>> '{}' from public.parametres where cle = 'url_fonctions');
begin
  if v_url is null or v_url = '' then return; end if;
  if not exists (select 1 from public.signabail_envois where statut = 'attente' and prochain_essai <= now()) then return; end if;
  perform net.http_post(
    url := v_url || '/signabail-envoi',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-releve', (select valeur from private.cles_service where nom = 'releve_secret')),
    body := '{"action":"expedier"}'::jsonb);
exception when others then
  raise warning 'signabail : expédition non demandée (%)', sqlerrm;
end $$;

/** Un état des lieux devient « signé » : s'il vient d'un bail Signabail et que le compte est relié, il se met en file. */
create function private.signabail_a_envoyer() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_compte text;
  v_bail text;
begin
  select signabail_compte_id into v_compte from public.organisations where id = new.organisation_id;
  -- Une sortie repartie d'une entrée née d'un bail hérite du bail de cette entrée.
  v_bail := coalesce(new.signabail_bail_id, (select e.signabail_bail_id from public.edl e where e.id = new.entree_id and e.organisation_id = new.organisation_id));
  if v_compte is not null and v_bail is not null then
    insert into public.signabail_envois (edl_id, organisation_id, compte_id, bail_id, message_id)
    values (new.id, new.organisation_id, v_compte, v_bail, 'constatio-edl-signe-' || new.id)
    on conflict (message_id) do nothing;
    perform private.expedier_signabail();
  end if;
  return null;
exception when others then
  -- La signature prime : un échec ici ne l'annule jamais.
  raise warning 'signabail : mise en file impossible (%)', sqlerrm;
  return null;
end $$;
create trigger edl_signabail_signe after update of statut on public.edl
  for each row when (new.statut = 'signe' and old.statut is distinct from new.statut) execute function private.signabail_a_envoyer();

-- ── Suivi pour les administrateurs : des nombres et des états, aucun contenu ───────────────────
create function public.admin_signabail_envois() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.exiger_admin();
  return jsonb_build_object(
    'adresse', (select valeur #>> '{}' from public.parametres where cle = 'signabail_reception_url'),
    'secret_regle', exists (select 1 from private.cles_service where nom = 'signabail_secret'),
    'compteurs', (select jsonb_build_object(
        'recus',      count(*) filter (where statut = 'envoye' and resultat in ('recu', 'deja')),
        'refuses',    count(*) filter (where statut = 'envoye' and resultat = 'refuse'),
        'essais',     count(*) filter (where statut = 'envoye' and resultat = 'ignore'),
        'abandonnes', count(*) filter (where statut = 'abandonne'),
        'en_attente', count(*) filter (where statut = 'attente')) from public.signabail_envois),
    'derniers', coalesce((select jsonb_agg(x order by x ->> 'cree_le' desc) from (
      select jsonb_build_object('id', e.id, 'statut', e.statut, 'resultat', e.resultat, 'tentatives', e.tentatives, 'cree_le', e.cree_le, 'note', e.note) x
      from public.signabail_envois e order by e.cree_le desc limit 20) s), '[]'));
end $$;
revoke execute on function public.admin_signabail_envois() from public, anon;
grant execute on function public.admin_signabail_envois() to authenticated, service_role;

-- ── File planifiée : toutes les quinze minutes ─────────────────────────────────────────────────
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') and exists (select 1 from pg_available_extensions where name = 'pg_net') then
    perform cron.schedule('constatio-signabail', '*/15 * * * *', 'select private.expedier_signabail()');
  else
    raise notice 'pg_cron ou pg_net absents : file Signabail non planifiée.';
  end if;
end $$;
commit;
