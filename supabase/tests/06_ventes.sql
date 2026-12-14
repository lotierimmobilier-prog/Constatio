-- Ventes : chiffre d'affaires lu dans les paiements confirmés, paniers, crédits offerts. Une transaction, annulée à la fin.
\set ON_ERROR_STOP on
begin;
create schema t;
create function t.egal(p_nom text, p_obtenu text, p_attendu text) returns void language plpgsql as $$
begin
  if p_obtenu is distinct from p_attendu then raise exception 'ÉCHEC : « % » : obtenu %, attendu %', p_nom, p_obtenu, p_attendu; end if;
  raise notice 'ok   % = %', p_nom, p_obtenu;
end $$;
create function t.evt(p_id text, p_type text, p_reel boolean, p_objet jsonb, p_le timestamptz default now()) returns void language sql as $$
  insert into public.webhook_evenements (source, evenement_id, type, payload, traite_le, created_at)
  values ('stripe', p_id, p_type, jsonb_build_object('id', p_id, 'type', p_type, 'livemode', p_reel, 'data', jsonb_build_object('object', p_objet)), now(), p_le)
$$;

do $$
declare
  u uuid := gen_random_uuid(); org uuid := gen_random_uuid(); s jsonb;
begin
  insert into auth.users (id, email) values (u, 'zzrec-ventes@constatio.test');
  insert into public.organisations (id, nom, type) values (org, 'ZZREC Ventes', 'particulier');

  -- Sans rôle d'administration : refus.
  perform set_config('request.jwt.claim.sub', u::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    perform public.admin_ventes();
    raise exception 'ÉCHEC : admin_ventes aurait dû être refusé';
  exception when insufficient_privilege or raise_exception then
    if sqlerrm like 'ÉCHEC%' then raise; end if;
    raise notice 'ok   refusé  : ventes sans rôle d''administration';
  end;
  begin
    perform public.panier_ouvrir(org, 'edl_unite', 990, 'cs_pirate', false);
    raise exception 'ÉCHEC : panier_ouvrir aurait dû être refusé';
  exception when insufficient_privilege then raise notice 'ok   refusé  : un client n''écrit pas de panier';
  end;
  perform set_config('role', 'postgres', true);
end $$;

create or replace function private.exiger_admin(p_super boolean default false) returns void language sql as $$ select $$;
do $$
declare org uuid := (select id from public.organisations where nom = 'ZZREC Ventes'); s jsonb;
begin
  -- Achats réels : un à l'unité payé ; un pack annoncé deux fois (payé plus tard) ne compte qu'une fois.
  perform t.evt('evt_1', 'checkout.session.completed', true, '{"id":"cs_1","mode":"payment","payment_status":"paid","amount_total":990,"metadata":{"tarif_code":"edl_unite"}}');
  perform t.evt('evt_2', 'checkout.session.completed', true, '{"id":"cs_2","mode":"payment","payment_status":"unpaid","amount_total":5900,"metadata":{"tarif_code":"pack_10"}}');
  perform t.evt('evt_3', 'checkout.session.async_payment_succeeded', true, '{"id":"cs_2","mode":"payment","payment_status":"paid","amount_total":5900,"metadata":{"tarif_code":"pack_10"}}');
  -- Abonnement : la session n'est pas comptée, ses factures le sont ; la facture d'un achat ponctuel non plus.
  perform t.evt('evt_4', 'checkout.session.completed', true, '{"id":"cs_3","mode":"subscription","payment_status":"paid","amount_total":2990,"metadata":{"tarif_code":"premium_pro"}}');
  perform t.evt('evt_5', 'invoice.paid', true, '{"id":"in_1","billing_reason":"subscription_create","amount_paid":2990,"subscription_details":{"metadata":{"tarif_code":"premium_pro"}}}');
  perform t.evt('evt_6', 'invoice.paid', true, '{"id":"in_2","billing_reason":"subscription_cycle","amount_paid":2990,"subscription_details":{"metadata":{"tarif_code":"premium_pro"}}}', now() - interval '70 days');
  perform t.evt('evt_7', 'invoice.paid', true, '{"id":"in_3","billing_reason":"manual","amount_paid":990}');
  -- Environnement d'essai de Stripe : à part.
  perform t.evt('evt_8', 'checkout.session.completed', false, '{"id":"cs_t","mode":"payment","payment_status":"paid","amount_total":1490,"metadata":{"tarif_code":"pack_entree_sortie"}}');

  -- Un paiement que le site a écarté (réel reçu en mode test) ou qui a échoué n'est pas du chiffre d'affaires.
  perform t.evt('evt_e', 'checkout.session.completed', true, '{"id":"cs_e","mode":"payment","payment_status":"paid","amount_total":4500,"metadata":{"tarif_code":"pack_5"}}');
  update public.webhook_evenements set erreur = 'écarté : message réel reçu en mode test' where evenement_id = 'evt_e';
  -- Paniers : un en cours, un payé (cs_1), un clos par Stripe, un de plus de 24 h.
  insert into public.paniers (organisation_id, tarif_code, montant_cents, session_id, created_at) values
    (org, 'pack_5', 3490, 'cs_ouvert', now() - interval '2 hours'), (org, 'edl_unite', 990, 'cs_1', now() - interval '3 hours'),
    (org, 'pack_10', 5900, 'cs_clos', now() - interval '5 hours'), (org, 'edl_unite', 990, 'cs_vieux', now() - interval '3 days');
  perform t.evt('evt_9', 'checkout.session.expired', true, '{"id":"cs_clos","mode":"payment","payment_status":"unpaid"}');

  -- Crédits offerts avec un bail Signabail : 3 offerts, 1 utilisé.
  insert into public.credit_lots (organisation_id, origine, quantite, restant, expire_le, reference) values
    (org, 'signabail', 2, 1, now() + interval '1 year', 'zzrec-bail-1'), (org, 'signabail', 1, 1, now() + interval '1 year', 'zzrec-bail-2');

  s := public.admin_ventes();
  perform t.egal('chiffre d''affaires réel', s #>> '{ca,total}', (990 + 5900 + 2990 + 2990)::text);
  perform t.egal('ventes réelles', s #>> '{ca,ventes}', '4');
  perform t.egal('30 jours', s #>> '{ca,trente_jours}', (990 + 5900 + 2990)::text);
  perform t.egal('essais à part', s #>> '{ca,essai}', '1490');
  perform t.egal('offre en tête', s #>> '{par_offre,0,montant_cents}', '5980');
  perform t.egal('paniers en cours', jsonb_array_length(s -> 'paniers')::text, '1');
  perform t.egal('panier en cours : montant', s #>> '{paniers,0,montant_cents}', '3490');
  perform t.egal('paniers abandonnés', s #>> '{paniers_abandonnes_30j,nombre}', '2');
  perform t.egal('paniers abandonnés : montant', s #>> '{paniers_abandonnes_30j,montant_cents}', (5900 + 990)::text);
  perform t.egal('Signabail : offerts', s #>> '{signabail,offerts}', ((select coalesce(sum(quantite), 0) from public.credit_lots where origine = 'signabail'))::text);
  perform t.egal('Signabail : utilisés', s #>> '{signabail,utilises}', '1');
  perform t.egal('Signabail : restants', s #>> '{signabail,restants}', '2');
end $$;
rollback;
\echo TOUS LES TESTS VENTES PASSENT
