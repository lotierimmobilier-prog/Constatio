-- Constatio : mise à jour de la base n° 26 (liaison Quittancio : suivi, essais, renvoi). À appliquer après la n° 25.
begin;
-- =============================================================================
-- Constatio — 26 : liaison Quittancio, quatre améliorations
-- -----------------------------------------------------------------------------
--   1. Mode test : le message part avec « test: true » au lieu d'être écarté. Quittancio vérifie la
--      signature et la forme, puis répond « ignore » : un contrôle de bout en bout, sans rien ranger.
--      La ligne garde « essai = true ».
--   2. Titulaire de plusieurs comptes : il choisit lequel relier ou délier
--      (« quittancio_comptes », « quittancio_delier(compte) »).
--   3. Suivi de l'administration : nombre d'envois par issue (reçus, déjà reçus, refusés, essais,
--      inconnus, abandonnés, en attente). Aucun contenu d'état des lieux, aucun nom, aucune adresse.
--   4. PDF signé trop lourd : sa taille est gardée (« octets ») ; la limite se règle dans
--      l'administration (2 Mo par défaut, celle de Quittancio) et l'envoi se relance à la main.
-- Rien n'est supprimé : la file et le journal existants restent tels quels.
-- =============================================================================

-- ── La file : pourquoi une ligne attend ou s'est arrêtée, taille du PDF, essai, relance ──────────
alter table public.quittancio_envois
  add column motif      text check (motif in ('inconnu', 'echec', 'format', 'refus_taille', 'pdf_trop_lourd', 'pdf_vide', 'pdf_illisible', 'empreinte', 'sans_document', 'liaison_retiree')),
  add column octets     integer check (octets >= 0),      -- taille de l'exemplaire signé, relevée à l'envoi
  add column essai      boolean not null default false,   -- parti avec « test: true »
  add column relance_le timestamptz,                      -- dernier renvoi manuel : le délai de quatorze jours repart de là
  add column relances   smallint not null default 0;
update public.quittancio_envois set motif = 'liaison_retiree' where statut = 'abandonne' and note like 'liaison retirée%';

-- ── Limite de taille du PDF : un réglage, pas une constante ────────────────────────────────────
insert into public.parametres (cle, valeur) values ('quittancio_pdf_max_octets', '2097152') on conflict (cle) do nothing;

/** La limite en vigueur, toujours entre 1 et 20 Mo, même si le réglage a été abîmé. */
create function private.quittancio_pdf_max() returns integer
language sql stable security definer set search_path = '' as $$
  select least(greatest(coalesce((select case when jsonb_typeof(valeur) = 'number' then (valeur #>> '{}')::numeric::integer end
                                    from public.parametres where cle = 'quittancio_pdf_max_octets'), 2097152), 1048576), 20971520)
$$;

create or replace function public.cles_quittancio() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'mode_test', coalesce((select (valeur)::text <> 'false' from public.parametres where cle = 'mode_test'), true),
    'url', (select valeur from private.cles_service where nom = 'quittancio_url'),
    'secret', (select valeur from private.cles_service where nom = 'quittancio_secret'),
    'pdf_max_octets', private.quittancio_pdf_max())
$$;

/** Le super administrateur règle la taille maximale du PDF envoyé à Quittancio, en mégaoctets (1 à 20). */
create function public.admin_quittancio_limite(p_mo numeric) returns integer
language plpgsql security definer set search_path = '' as $$
declare v integer;
begin
  perform private.exiger_admin(true);
  if p_mo is null or p_mo < 1 or p_mo > 20 then
    raise exception 'La taille maximale se règle entre 1 et 20 Mo.' using errcode = 'P0001';
  end if;
  v := round(p_mo * 1048576)::integer;
  insert into public.parametres (cle, valeur) values ('quittancio_pdf_max_octets', to_jsonb(v))
  on conflict (cle) do update set valeur = excluded.valeur;
  perform private.journal_admin('quittancio.limite', 'quittancio_pdf_max_octets', jsonb_build_object('octets', v));
  return v;
end $$;
revoke execute on function public.admin_quittancio_limite(numeric) from public, anon;
grant execute on function public.admin_quittancio_limite(numeric) to authenticated;

-- ── Plusieurs comptes pour un même titulaire ───────────────────────────────────────────────────
/** Les comptes dont l'appelant est titulaire, avec leur liaison éventuelle. Sert à choisir lequel relier. */
create function public.quittancio_comptes() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('organisation_id', o.id, 'nom', o.nom, 'relie_a', l.nom_compte, 'relie_le', l.relie_le) order by m.created_at, o.id), '[]'::jsonb)
  from public.organisation_membres m
  join public.organisations o on o.id = m.organisation_id
  left join public.liaison_quittancio l on l.organisation_id = o.id
  where m.user_id = (select auth.uid()) and m.role = 'proprietaire'
$$;
revoke all on function public.quittancio_comptes() from public, anon;
grant execute on function public.quittancio_comptes() to authenticated;

drop function public.quittancio_delier();
/** Le titulaire délie un compte. Sans précision : son seul compte relié ; s'il en a plusieurs, il doit dire lequel. */
create function public.quittancio_delier(p_org uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid;
  v_nb integer;
begin
  select count(*), min(m.organisation_id::text)::uuid into v_nb, v_org from public.organisation_membres m
   where m.user_id = (select auth.uid()) and m.role = 'proprietaire'
     and (p_org is null or m.organisation_id = p_org)
     and exists (select 1 from public.liaison_quittancio l where l.organisation_id = m.organisation_id);
  if v_nb = 0 then raise exception 'Réservé au titulaire d''un compte relié à Quittancio.' using errcode = '42501'; end if;
  if v_nb > 1 then raise exception 'Plusieurs de vos comptes sont reliés : choisissez celui à délier.' using errcode = 'P0001'; end if;
  delete from public.liaison_quittancio where organisation_id = v_org;
  update public.quittancio_envois set statut = 'abandonne', termine_le = now(), motif = 'liaison_retiree', note = 'liaison retirée par le titulaire'
   where organisation_id = v_org and statut = 'attente';
  insert into public.quittancio_journal (organisation_id, acteur_id, evenement) values (v_org, (select auth.uid()), 'liaison.retiree');
end $$;
revoke all on function public.quittancio_delier(uuid) from public, anon;
grant execute on function public.quittancio_delier(uuid) to authenticated, service_role;

-- ── Suivi pour les administrateurs : des nombres, jamais de contenu ────────────────────────────
create or replace function public.admin_quittancio() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.exiger_admin();
  return jsonb_build_object(
    'comptes_relies', (select count(*) from public.liaison_quittancio),
    'pdf_max_octets', private.quittancio_pdf_max(),
    'envois', coalesce((select jsonb_object_agg(statut, n) from (select statut, count(*) n from public.quittancio_envois group by statut) s), '{}'),
    -- Par issue. « inconnus » : envois que Quittancio ne sait rattacher à aucun compte relié (en attente ou abandonnés pour cela).
    'compteurs', (select jsonb_build_object(
        'recus',      count(*) filter (where statut = 'envoye' and resultat = 'recu'),
        'deja_recus', count(*) filter (where statut = 'envoye' and resultat = 'deja'),
        'refuses',    count(*) filter (where statut = 'envoye' and resultat = 'refuse'),
        'essais',     count(*) filter (where statut = 'envoye' and resultat = 'ignore'),
        'inconnus',   count(*) filter (where motif = 'inconnu'),
        'abandonnes', count(*) filter (where statut = 'abandonne'),
        'en_attente', count(*) filter (where statut = 'attente'),
        'trop_lourds', count(*) filter (where statut = 'abandonne' and motif = 'pdf_trop_lourd')) from public.quittancio_envois),
    -- Envois arrêtés qu'un administrateur peut relancer après réglage (taille, secret, adresse…).
    'a_renvoyer', coalesce((select jsonb_agg(x order by x ->> 'termine_le' desc) from (
      select jsonb_build_object('id', e.id, 'motif', e.motif, 'octets', e.octets, 'termine_le', e.termine_le, 'relances', e.relances, 'note', e.note) x
      from public.quittancio_envois e
      where e.statut = 'abandonne' and e.motif is distinct from 'liaison_retiree'
        and exists (select 1 from public.liaison_quittancio l where l.organisation_id = e.organisation_id)
      order by e.termine_le desc nulls last limit 30) s), '[]'),
    'derniers', coalesce((select jsonb_agg(x order by x ->> 'cree_le' desc) from (
      select jsonb_build_object('id', e.id, 'edl', e.edl_id, 'statut', e.statut, 'resultat', e.resultat, 'motif', e.motif, 'octets', e.octets, 'essai', e.essai,
                                'tentatives', e.tentatives, 'echecs', e.echecs, 'cree_le', e.cree_le, 'note', e.note) x
      from public.quittancio_envois e order by e.cree_le desc limit 30) s), '[]'));
end $$;

/** Un administrateur relance un envoi arrêté (PDF trop lourd, secret corrigé…). Le message garde son identifiant : jamais de doublon chez Quittancio. */
create function public.admin_quittancio_renvoyer(p_envoi uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare e public.quittancio_envois;
begin
  perform private.exiger_admin();
  select * into e from public.quittancio_envois where id = p_envoi for update;
  if not found then raise exception 'Envoi introuvable.' using errcode = 'P0001'; end if;
  if e.statut <> 'abandonne' then raise exception 'Seul un envoi arrêté se relance.' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.liaison_quittancio where organisation_id = e.organisation_id) then
    raise exception 'Ce compte n''est plus relié à Quittancio : rien à renvoyer.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.edl where id = e.edl_id and statut = 'signe') then
    raise exception 'Cet état des lieux n''est plus signé : rien à renvoyer.' using errcode = 'P0001';
  end if;
  update public.quittancio_envois
     set statut = 'attente', resultat = null, motif = null, echecs = 0, prochain_essai = now(), termine_le = null,
         relance_le = now(), relances = relances + 1, note = 'renvoi demandé par un administrateur'
   where id = p_envoi;
  perform private.journal_admin('quittancio.renvoi', p_envoi::text, jsonb_build_object('motif_precedent', e.motif, 'octets', e.octets));
  perform private.expedier_quittancio();
  return 'attente';
end $$;
revoke execute on function public.admin_quittancio_renvoyer(uuid) from public, anon;
grant execute on function public.admin_quittancio_renvoyer(uuid) to authenticated;
commit;
