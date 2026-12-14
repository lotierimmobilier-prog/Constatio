-- =============================================================================
-- Constatio — 34 : chiffre d'affaires, paniers en cours, états des lieux offerts
-- -----------------------------------------------------------------------------
-- Pour le tableau de bord de l'administration.
--   * Chiffre d'affaires : lu dans les paiements confirmés par Stripe, déjà conservés
--     (webhook_evenements). Seuls les paiements RÉELS comptent ; ceux de l'environnement
--     d'essai de Stripe sont montrés à part. Montants TTC, remboursements non déduits.
--       - achat ponctuel : « checkout.session.completed » payé (mode « payment ») ;
--       - abonnement     : « invoice.paid » d'une facture d'abonnement (première échéance
--                          et renouvellements) — la session d'un abonnement n'est pas
--                          comptée, sa facture l'est déjà.
--   * Paniers : rien n'était gardé d'une commande commencée. La fonction « paiement » note
--     désormais chaque page de paiement ouverte ; un panier est « en cours » tant que Stripe
--     ne l'a ni confirmé ni clos, pendant 24 heures (durée de vie d'une page de paiement),
--     « abandonné » ensuite.
--   * États des lieux offerts avec un bail Signabail : crédits offerts, utilisés, restants.
-- Aucune fonction de paiement existante n'est modifiée.
-- =============================================================================

create table public.paniers (
  id              uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  tarif_code      text not null,
  edl_id          uuid references public.edl (id) on delete set null,
  montant_cents   integer not null check (montant_cents >= 0),
  session_id      text not null unique,          -- la page de paiement chez Stripe
  essai           boolean not null default false, -- ouvert en mode test
  created_at      timestamptz not null default now()
);
create index paniers_date on public.paniers (created_at desc);
alter table public.paniers enable row level security;
-- Aucune règle : lu par l'administration, écrit par le serveur.

/** La fonction « paiement » signale une page de paiement ouverte. */
create function public.panier_ouvrir(p_org uuid, p_tarif text, p_montant integer, p_session text, p_essai boolean, p_edl uuid default null) returns void
language sql security definer set search_path = '' as $$
  insert into public.paniers (organisation_id, tarif_code, montant_cents, session_id, essai, edl_id)
  values (p_org, p_tarif, greatest(coalesce(p_montant, 0), 0), p_session, coalesce(p_essai, false), p_edl)
  on conflict (session_id) do nothing
$$;
revoke all on function public.panier_ouvrir(uuid, text, integer, text, boolean, uuid) from public, anon, authenticated;
grant execute on function public.panier_ouvrir(uuid, text, integer, text, boolean, uuid) to service_role;

/** Les encaissements confirmés par Stripe, un par ligne. */
create view private.encaissements with (security_invoker = true) as
  -- Achats ponctuels : la page de paiement, une fois payée. Une seule ligne par page, même si Stripe l'annonce deux fois.
  select distinct on (w.payload #>> '{data,object,id}')
    w.created_at as le,
    coalesce((w.payload #>> '{data,object,amount_total}')::bigint, 0) as montant_cents,
    coalesce((w.payload ->> 'livemode')::boolean, false) as reel,
    w.payload #>> '{data,object,metadata,tarif_code}' as tarif_code,
    w.payload #>> '{data,object,id}' as reference,
    'achat'::text as nature
  from public.webhook_evenements w
  where w.source = 'stripe' and w.type in ('checkout.session.completed', 'checkout.session.async_payment_succeeded')
    and w.payload #>> '{data,object,mode}' = 'payment' and w.payload #>> '{data,object,payment_status}' = 'paid'
    -- Seulement ce que le site a réellement pris en compte : un message écarté ou en erreur n'a rien crédité.
    and w.traite_le is not null and w.erreur is null
  union all
  -- Abonnements : chaque facture payée (la première et les renouvellements).
  select w.created_at, coalesce((w.payload #>> '{data,object,amount_paid}')::bigint, 0), coalesce((w.payload ->> 'livemode')::boolean, false),
    coalesce(w.payload #>> '{data,object,subscription_details,metadata,tarif_code}', w.payload #>> '{data,object,parent,subscription_details,metadata,tarif_code}',
             w.payload #>> '{data,object,lines,data,0,metadata,tarif_code}'),
    w.payload #>> '{data,object,id}', 'abonnement'
  from public.webhook_evenements w
  where w.source = 'stripe' and w.type = 'invoice.paid' and w.payload #>> '{data,object,billing_reason}' like 'subscription%'
    and w.traite_le is not null and w.erreur is null;

/** Ce que le tableau de bord montre des ventes. */
create function public.admin_ventes() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_mois timestamptz := date_trunc('month', now() at time zone 'Europe/Paris') at time zone 'Europe/Paris';
begin
  perform private.exiger_admin();
  return jsonb_build_object(
    'ca', (select jsonb_build_object(
        'total', coalesce(sum(montant_cents) filter (where reel), 0),
        'ventes', count(*) filter (where reel),
        'mois', coalesce(sum(montant_cents) filter (where reel and le >= v_mois), 0),
        'mois_precedent', coalesce(sum(montant_cents) filter (where reel and le >= v_mois - interval '1 month' and le < v_mois), 0),
        'trente_jours', coalesce(sum(montant_cents) filter (where reel and le > now() - interval '30 days'), 0),
        'ventes_30j', count(*) filter (where reel and le > now() - interval '30 days'),
        'essai', coalesce(sum(montant_cents) filter (where not reel), 0),
        'ventes_essai', count(*) filter (where not reel)) from private.encaissements),
    'par_offre', (select coalesce(jsonb_agg(to_jsonb(x) order by x.montant_cents desc, x.libelle), '[]') from (
        select coalesce(t.libelle, e.tarif_code, 'Offre non précisée') libelle, count(*) ventes, sum(e.montant_cents) montant_cents
        from private.encaissements e left join public.tarifs t on t.code = e.tarif_code where e.reel group by 1) x),
    'paniers', (select coalesce(jsonb_agg(to_jsonb(x) order by x.depuis desc), '[]') from (
        select p.id, o.nom compte, coalesce(t.libelle, p.tarif_code) offre, p.montant_cents, p.essai, p.created_at depuis
        from public.paniers p join public.organisations o on o.id = p.organisation_id left join public.tarifs t on t.code = p.tarif_code
        where p.created_at > now() - interval '24 hours'
          and not exists (select 1 from public.webhook_evenements w where w.source = 'stripe' and w.type like 'checkout.session.%' and w.payload #>> '{data,object,id}' = p.session_id)
        order by p.created_at desc limit 50) x),
    'paniers_abandonnes_30j', (select jsonb_build_object('nombre', count(*), 'montant_cents', coalesce(sum(p.montant_cents), 0)) from public.paniers p
        where not p.essai and p.created_at > now() - interval '30 days'
          and not exists (select 1 from public.webhook_evenements w where w.source = 'stripe' and w.type in ('checkout.session.completed', 'checkout.session.async_payment_succeeded') and w.payload #>> '{data,object,id}' = p.session_id)
          and (p.created_at <= now() - interval '24 hours' or exists (select 1 from public.webhook_evenements w where w.source = 'stripe' and w.type = 'checkout.session.expired' and w.payload #>> '{data,object,id}' = p.session_id))),
    'paniers_depuis', (select min(created_at) from public.paniers),
    'signabail', jsonb_build_object(
        'offerts', (select coalesce(sum(quantite), 0) from public.credit_lots where origine = 'signabail'),
        'utilises', (select coalesce(sum(quantite - restant), 0) from public.credit_lots where origine = 'signabail'),
        'restants', (select coalesce(sum(restant), 0) from public.credit_lots where origine = 'signabail' and expire_le > now()),
        'expires', (select coalesce(sum(restant), 0) from public.credit_lots where origine = 'signabail' and expire_le <= now()),
        'offerts_30j', (select coalesce(sum(quantite), 0) from public.credit_lots where origine = 'signabail' and created_at > now() - interval '30 days'),
        'comptes', (select count(distinct organisation_id) from public.credit_lots where origine = 'signabail'),
        'edl', (select coalesce(jsonb_object_agg(statut, n), '{}') from (select statut, count(*) n from public.edl where source = 'signabail' group by statut) s)));
end $$;
revoke all on function public.admin_ventes() from public, anon;
grant execute on function public.admin_ventes() to authenticated;
revoke all on private.encaissements from public, anon, authenticated;
