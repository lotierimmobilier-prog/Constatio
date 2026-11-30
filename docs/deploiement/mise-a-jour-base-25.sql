begin;
-- =============================================================================
-- Constatio — 25 : liaison authentifiée avec Quittancio (gestion locative)
-- -----------------------------------------------------------------------------
-- Le titulaire d'un compte Constatio relie son compte à son compte Quittancio avec un code à
-- usage unique donné par Quittancio (fonction « quittancio-relier »). Ensuite, chaque état des lieux
-- qui devient « signé » est envoyé à Quittancio, une fois, dans les documents du bailleur (fonction
-- « quittancio », file toutes les quinze minutes, même mécanique que les e-mails).
--   * deux clés de service, saisies par le super administrateur, jamais relues :
--       quittancio_url     adresse de base (ex. https://quittancio.fr/api/liaison)
--       quittancio_secret  le même secret que CONSTATIO_WEBHOOK_SECRET chez Quittancio
--     Si l'une manque, tout est inerte : la file attend, rien ne part ;
--   * « liaison_quittancio » : un compte relié ou non (une ligne par organisation) ;
--   * « quittancio_envois » : la file et l'historique des envois, un par état des lieux
--     (l'identifiant du message en est dérivé : un rejeu ne crée jamais de doublon chez Quittancio) ;
--   * « quittancio_journal » : journal d'audit en ajout seul (liaison, déliaison).
-- Seul le titulaire (rôle « proprietaire ») relie et délie. En mode test, rien ne part.
-- =============================================================================

-- ── Clés de service ────────────────────────────────────────────────────────────────────────────
alter table private.cles_service drop constraint cles_service_nom_check;
alter table private.cles_service add constraint cles_service_nom_check
  check (nom in ('stripe_cle_test', 'stripe_webhook_test', 'stripe_cle_reelle', 'stripe_webhook_reel', 'docuseal_cle', 'docuseal_url', 'releve_secret',
                 'smtp_utilisateur', 'smtp_mot_de_passe', 'smtp_hote', 'comptes_secret', 'signabail_secret', 'quittancio_url', 'quittancio_secret'));

create or replace function public.admin_definir_cle(p_nom text, p_valeur text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v text := nullif(btrim(coalesce(p_valeur, '')), '');
  v_lisible boolean := p_nom in ('docuseal_url', 'smtp_utilisateur', 'smtp_hote', 'quittancio_url');
begin
  perform private.exiger_admin(true);
  if p_nom not in ('stripe_cle_test', 'stripe_webhook_test', 'stripe_cle_reelle', 'stripe_webhook_reel', 'docuseal_cle', 'docuseal_url', 'smtp_utilisateur', 'smtp_mot_de_passe', 'smtp_hote',
                   'signabail_secret', 'quittancio_url', 'quittancio_secret') then
    raise exception 'Clé inconnue.' using errcode = 'P0001';
  end if;
  if v is null then
    delete from private.cles_service where nom = p_nom;
    perform private.journal_admin('cle.effacee', p_nom);
    return;
  end if;
  if (p_nom = 'stripe_cle_test'   and v !~ '^(sk|rk)_test_[A-Za-z0-9]{16,}$')
  or (p_nom = 'stripe_cle_reelle' and v !~ '^(sk|rk)_live_[A-Za-z0-9]{16,}$')
  or (p_nom like 'stripe_webhook_%' and v !~ '^whsec_[A-Za-z0-9]{16,}$')
  or (p_nom = 'docuseal_cle' and v !~ '^[A-Za-z0-9_-]{20,}$')
  or (p_nom = 'docuseal_url' and v !~ '^https?://[A-Za-z0-9.:-]+(/[A-Za-z0-9/_-]*)?$')
  or (p_nom = 'smtp_utilisateur' and v !~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$')
  or (p_nom = 'smtp_hote' and v !~ '^[A-Za-z0-9.-]+(:[0-9]{2,5})?$')
  or (p_nom = 'smtp_mot_de_passe' and (char_length(v) < 8 or v ~ '[\r\n]'))
  or (p_nom = 'signabail_secret' and v !~ '^[A-Za-z0-9_-]{32,128}$')
  -- Adresse de base de Quittancio : en https (le secret signe chaque message, mais le PDF ne doit pas circuler en clair).
  or (p_nom = 'quittancio_url' and v !~ '^https://[A-Za-z0-9.-]+(:[0-9]{2,5})?(/[A-Za-z0-9/_-]*)?$' and v !~ '^http://(localhost|127\.0\.0\.1)(:[0-9]{2,5})?(/[A-Za-z0-9/_-]*)?$')
  -- Le même secret que CONSTATIO_WEBHOOK_SECRET chez Quittancio : 32 caractères au moins (openssl rand -hex 32).
  or (p_nom = 'quittancio_secret' and v !~ '^[A-Za-z0-9_-]{32,128}$') then
    raise exception 'Cette valeur n''a pas la forme attendue pour cette clé.' using errcode = 'P0001';
  end if;
  insert into private.cles_service (nom, valeur, par) values (p_nom, v, (select auth.uid()))
  on conflict (nom) do update set valeur = excluded.valeur, updated_at = now(), par = excluded.par;
  perform private.journal_admin('cle.enregistree', p_nom, jsonb_build_object('fin', case when v_lisible then v when p_nom = 'smtp_mot_de_passe' then '••••' else right(v, 4) end));
end $$;

create or replace function public.admin_cles() returns table (nom text, fin text, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.exiger_admin(true);
  return query select c.nom, case when c.nom in ('docuseal_url', 'smtp_utilisateur', 'smtp_hote', 'quittancio_url') then c.valeur when c.nom = 'smtp_mot_de_passe' then '••••' else right(c.valeur, 4) end, c.updated_at
  from private.cles_service c where c.nom not in ('releve_secret', 'comptes_secret') order by c.nom;
end $$;

/** Pour les fonctions serveur : l'adresse et le secret de Quittancio (null tant qu'ils ne sont pas saisis). */
create function public.cles_quittancio() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'mode_test', coalesce((select (valeur)::text <> 'false' from public.parametres where cle = 'mode_test'), true),
    'url', (select valeur from private.cles_service where nom = 'quittancio_url'),
    'secret', (select valeur from private.cles_service where nom = 'quittancio_secret'))
$$;
revoke all on function public.cles_quittancio() from public, anon, authenticated;
grant execute on function public.cles_quittancio() to service_role;

-- ── Le compte est-il relié ? ───────────────────────────────────────────────────────────────────
create table public.liaison_quittancio (
  organisation_id uuid primary key references public.organisations (id) on delete cascade,
  email           text not null,               -- adresse vérifiée du titulaire au moment de la liaison (reprise dans les messages)
  nom_compte      text not null,               -- nom du compte Quittancio, tel que Quittancio l'a donné
  relie_par       uuid references auth.users (id) on delete set null,
  relie_le        timestamptz not null default now()
);
alter table public.liaison_quittancio enable row level security;
revoke all on public.liaison_quittancio from public, anon, authenticated;
-- Les membres voient « relié à … » ; l'adresse du titulaire et l'auteur ne se lisent pas depuis le navigateur. Aucune écriture directe.
grant select (organisation_id, nom_compte, relie_le) on public.liaison_quittancio to authenticated;
grant select, insert, update, delete on public.liaison_quittancio to service_role;
create policy liaison_quittancio_lecture on public.liaison_quittancio for select to authenticated using (private.est_membre(organisation_id));

-- ── Journal d'audit (ajout seul) ───────────────────────────────────────────────────────────────
create table public.quittancio_journal (
  id              bigint generated always as identity primary key,
  organisation_id uuid not null,               -- sans clé étrangère : la trace survit à la suppression du compte
  acteur_id       uuid,
  evenement       text not null check (evenement in ('liaison.etablie', 'liaison.refusee', 'liaison.retiree')),
  details         jsonb not null default '{}',
  created_at      timestamptz not null default now()
);
create index quittancio_journal_org_idx on public.quittancio_journal (organisation_id, created_at desc);
alter table public.quittancio_journal enable row level security;
revoke all on public.quittancio_journal from public, anon, authenticated;
grant select, insert on public.quittancio_journal to service_role;
create function private.verrou_quittancio_journal() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Le journal de la liaison Quittancio ne se modifie pas.' using errcode = 'P0001';
end $$;
create trigger quittancio_journal_verrou before update or delete on public.quittancio_journal
  for each row execute function private.verrou_quittancio_journal();

-- ── File et historique des envois ──────────────────────────────────────────────────────────────
create table public.quittancio_envois (
  id              uuid primary key default gen_random_uuid(),
  edl_id          uuid not null references public.edl (id) on delete cascade,
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  message_id      text not null unique,        -- « constatio-edl-termine-<edl> » : un seul message par état des lieux
  statut          text not null default 'attente' check (statut in ('attente', 'envoye', 'abandonne')),
  resultat        text check (resultat in ('recu', 'deja', 'refuse', 'ignore')),   -- réponse définitive de Quittancio
  cree_le         timestamptz not null default now(),
  prochain_essai  timestamptz not null default now(),
  tentatives      smallint not null default 0,
  echecs          smallint not null default 0, -- échecs techniques (le refus « inconnu » n'en est pas un : il se réessaie 14 jours)
  termine_le      timestamptz,
  note            text
);
create index quittancio_envois_attente_idx on public.quittancio_envois (prochain_essai) where statut = 'attente';
alter table public.quittancio_envois enable row level security;
revoke all on public.quittancio_envois from public, anon, authenticated;
grant select, update on public.quittancio_envois to service_role;

-- ── Outils ─────────────────────────────────────────────────────────────────────────────────────
/** Demande à la fonction « quittancio » de vider la file. Sans adresse des fonctions ou sans pg_net : rien (la tâche planifiée repassera). */
create function private.expedier_quittancio() returns void
language plpgsql security definer set search_path = '' as $$
declare v_url text := (select valeur #>> '{}' from public.parametres where cle = 'url_fonctions');
begin
  if v_url is null or v_url = '' then return; end if;
  if not exists (select 1 from public.quittancio_envois where statut = 'attente' and prochain_essai <= now()) then return; end if;
  perform net.http_post(
    url := v_url || '/quittancio',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-releve', (select valeur from private.cles_service where nom = 'releve_secret')),
    body := '{"action":"expedier"}'::jsonb);
exception when others then
  -- Jamais une signature ne doit échouer parce qu'un envoi ne part pas.
  raise warning 'quittancio : expédition non demandée (%)', sqlerrm;
end $$;

/** Un état des lieux devient « signé » : si le compte est relié, il se met en file. Une seule ligne par état des lieux. */
create function private.quittancio_a_envoyer() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.liaison_quittancio where organisation_id = new.organisation_id) then
    insert into public.quittancio_envois (edl_id, organisation_id, message_id)
    values (new.id, new.organisation_id, 'constatio-edl-termine-' || new.id)
    on conflict (message_id) do nothing;
    perform private.expedier_quittancio();
  end if;
  return null;
exception when others then
  -- La signature prime : un échec ici ne l'annule jamais.
  raise warning 'quittancio : mise en file impossible (%)', sqlerrm;
  return null;
end $$;
create trigger edl_quittancio_signe after update of statut on public.edl
  for each row when (new.statut = 'signe' and old.statut is distinct from new.statut) execute function private.quittancio_a_envoyer();

-- ── Relier / délier ────────────────────────────────────────────────────────────────────────────
/** Pour la fonction « quittancio-relier » (serveur) : mémorise que ce compte est relié, une fois Quittancio d'accord. */
create function public.quittancio_relier_enregistrer(p_org uuid, p_user uuid, p_email text, p_nom_compte text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.organisation_membres where organisation_id = p_org and user_id = p_user and role = 'proprietaire') then
    raise exception 'Réservé au titulaire du compte.' using errcode = '42501';
  end if;
  insert into public.liaison_quittancio (organisation_id, email, nom_compte, relie_par)
  values (p_org, lower(btrim(p_email)), left(coalesce(nullif(btrim(p_nom_compte), ''), 'Quittancio'), 200), p_user)
  on conflict (organisation_id) do update set email = excluded.email, nom_compte = excluded.nom_compte, relie_par = excluded.relie_par, relie_le = now();
  insert into public.quittancio_journal (organisation_id, acteur_id, evenement, details)
  values (p_org, p_user, 'liaison.etablie', jsonb_build_object('compte_quittancio', left(coalesce(nullif(btrim(p_nom_compte), ''), 'Quittancio'), 200)));
end $$;
revoke all on function public.quittancio_relier_enregistrer(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.quittancio_relier_enregistrer(uuid, uuid, text, text) to service_role;

/** Pour la fonction « quittancio-relier » : trace un code refusé (sans le code). */
create function public.quittancio_relier_refuse(p_org uuid, p_user uuid, p_motif text) returns void
language sql security definer set search_path = '' as $$
  insert into public.quittancio_journal (organisation_id, acteur_id, evenement, details)
  values (p_org, p_user, 'liaison.refusee', jsonb_build_object('motif', left(coalesce(p_motif, ''), 60)))
$$;
revoke all on function public.quittancio_relier_refuse(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.quittancio_relier_refuse(uuid, uuid, text) to service_role;

/** Le titulaire délie son compte : on oublie la liaison ici et on arrête les envois en attente. Quittancio garde ce qu'il a déjà reçu. */
create function public.quittancio_delier() returns void
language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  select m.organisation_id into v_org from public.organisation_membres m
   where m.user_id = (select auth.uid()) and m.role = 'proprietaire' and exists (select 1 from public.liaison_quittancio l where l.organisation_id = m.organisation_id) limit 1;
  if v_org is null then raise exception 'Réservé au titulaire d''un compte relié à Quittancio.' using errcode = '42501'; end if;
  delete from public.liaison_quittancio where organisation_id = v_org;
  update public.quittancio_envois set statut = 'abandonne', termine_le = now(), note = 'liaison retirée par le titulaire'
   where organisation_id = v_org and statut = 'attente';
  insert into public.quittancio_journal (organisation_id, acteur_id, evenement) values (v_org, (select auth.uid()), 'liaison.retiree');
end $$;
revoke all on function public.quittancio_delier() from public, anon;
grant execute on function public.quittancio_delier() to authenticated, service_role;

-- ── Suivi pour les administrateurs : sans le moindre contenu d'état des lieux ──────────────────
create function public.admin_quittancio() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.exiger_admin();
  return jsonb_build_object(
    'comptes_relies', (select count(*) from public.liaison_quittancio),
    'envois', coalesce((select jsonb_object_agg(statut, n) from (select statut, count(*) n from public.quittancio_envois group by statut) s), '{}'),
    'derniers', coalesce((select jsonb_agg(x order by x ->> 'cree_le' desc) from (
      select jsonb_build_object('id', e.id, 'edl', e.edl_id, 'statut', e.statut, 'resultat', e.resultat, 'tentatives', e.tentatives, 'echecs', e.echecs, 'cree_le', e.cree_le, 'note', e.note) x
      from public.quittancio_envois e order by e.cree_le desc limit 30) s), '[]'));
end $$;
revoke execute on function public.admin_quittancio() from public, anon;
grant execute on function public.admin_quittancio() to authenticated, service_role;

-- ── File planifiée : toutes les quinze minutes ─────────────────────────────────────────────────
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') and exists (select 1 from pg_available_extensions where name = 'pg_net') then
    perform cron.schedule('constatio-quittancio', '*/15 * * * *', 'select private.expedier_quittancio()');
  else
    raise notice 'pg_cron ou pg_net absents : file Quittancio non planifiée.';
  end if;
end $$;
commit;
