-- Conformité (lot 1) : un état des lieux daté dans le futur ne se signe pas ; nouvelles colonnes.
-- Une seule transaction, annulée à la fin. Données fictives (ZZREC).
\set ON_ERROR_STOP on
begin;

create schema t;
grant usage on schema t to anon, authenticated, service_role;
create function t.connecter(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function t.role(p_role text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('role', p_role, true);
end $$;
create function t.refuse(p_nom text, p_sql text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    raise notice 'ok   refusé  : % (%)', p_nom, sqlerrm;
    return;
  end;
  raise exception 'ÉCHEC : « % » aurait dû être refusé', p_nom;
end $$;
create function t.lignes(p_nom text, p_sql text, p_attendu bigint) returns void language plpgsql as $$
declare n bigint;
begin
  execute p_sql;
  get diagnostics n = row_count;
  if n <> p_attendu then raise exception 'ÉCHEC : « % » a touché % ligne(s), attendu %', p_nom, n, p_attendu; end if;
  raise notice 'ok   % ligne(s) : %', n, p_nom;
end $$;
create function t.egal(p_nom text, p_obtenu text, p_attendu text) returns void language plpgsql as $$
begin
  if p_obtenu is distinct from p_attendu then raise exception 'ÉCHEC : « % » vaut %, attendu %', p_nom, p_obtenu, p_attendu; end if;
  raise notice 'ok   % = %', p_nom, p_obtenu;
end $$;

do $$
declare
  a uuid := '00000000-0000-4000-a000-00000000000a';
  org_a uuid; log_a uuid := gen_random_uuid();
  e_futur uuid := gen_random_uuid(); e_jour uuid := gen_random_uuid();
  p_futur uuid := gen_random_uuid(); p_jour uuid := gen_random_uuid(); p_mandataire uuid := gen_random_uuid();
  k_entree uuid := gen_random_uuid();
begin
  insert into auth.users (id, email, raw_user_meta_data) values (a, 'zzrec-a@example.test', '{"nom":"ZZREC Vidal"}');
  select organisation_id into org_a from public.organisation_membres where user_id = a;
  perform t.connecter(a);
  insert into public.logements (id, organisation_id, libelle, adresse, code_postal, ville, type_bien) values (log_a, org_a, 'ZZREC Garage', '12 rue des Balances', '34500', 'Béziers', 'garage');
  insert into public.edl (id, organisation_id, logement_id, type, date_edl) values (e_futur, org_a, log_a, 'entrant', now() + interval '2 days'), (e_jour, org_a, log_a, 'entrant', now());
  insert into public.edl_parties (id, edl_id, role, nom, user_id) values (p_futur, e_futur, 'bailleur', 'ZZREC Vidal', a), (p_jour, e_jour, 'bailleur', '', a);

  -- Mandataire professionnel : ses mentions sont portées par la partie -------------------------------
  insert into public.edl_parties (id, edl_id, role, nom, represente_id, siret, carte_pro_numero, carte_pro_cci, personne_morale)
    values (p_mandataire, e_jour, 'mandataire_bailleur', 'Agence ZZREC', p_jour, '73282932000074', 'CPI 3402 2018 000 030 123', 'Hérault', true);
  perform t.egal('mentions du mandataire enregistrées', (select siret || ' · ' || carte_pro_numero || ' · ' || carte_pro_cci from public.edl_parties where id = p_mandataire), '73282932000074 · CPI 3402 2018 000 030 123 · Hérault');
  perform t.egal('le bailleur représenté ne signe pas', (select doit_signer::text from public.edl_parties where id = p_jour), 'false');
  update public.edl_parties set nom = 'ZZREC Propriétaire', adresse = '3 rue B' where id = p_jour;

  -- Clés : la sortie garde le nombre remis à l'entrée -------------------------------------------------
  insert into public.edl_cles (id, edl_id, nature, nombre, destination) values (k_entree, e_jour, 'cle', 3, 'Porte du garage');
  insert into public.edl_cles (edl_id, nature, nombre, destination, origine_id, nombre_entree) values (e_futur, 'cle', 0, 'Porte du garage', k_entree, 3);
  perform t.egal('clé reprise : zéro restituée sur trois', (select nombre || ' sur ' || nombre_entree from public.edl_cles where edl_id = e_futur), '0 sur 3');
  perform t.refuse('nombre remis négatif', format('update public.edl_cles set nombre_entree = -1 where edl_id = %L', e_futur));

  -- Photos : origine de la date -------------------------------------------------------------------------
  perform t.refuse('origine de date inventée', format($q$insert into public.edl_photos (edl_id, storage_path, taille, sha256, pris_le, date_source) values (%L, 'x/y/photos/z.jpg', 10, 'a', now(), 'devinee')$q$, e_jour));
  insert into public.edl_photos (edl_id, storage_path, taille, sha256, pris_le, date_source) values (e_jour, org_a || '/' || e_jour || '/photos/z.jpg', 10, repeat('a', 64), now(), 'import');
  perform t.egal('photo importée notée comme telle', (select date_source from public.edl_photos where edl_id = e_jour), 'import');

  -- Signature : pas avant la date portée par le document -----------------------------------------------
  perform t.role('service_role');
  insert into public.credit_lots (organisation_id, origine, quantite, restant, expire_le, reference) values (org_a, 'achat', 5, 5, now() + interval '1 year', 'stripe:pi_ZZREC_D');
  perform t.connecter(a);
  perform public.edl_finaliser(e_futur);
  perform public.edl_finaliser(e_jour);
  perform t.role('service_role');
  perform public.edl_deposer_pdf(e_futur, org_a || '/' || e_futur || '/pdf/a.pdf', repeat('a', 64), a, 3, 1000);
  perform public.edl_deposer_pdf(e_jour, org_a || '/' || e_jour || '/pdf/a.pdf', repeat('a', 64), a, 3, 1000);
  perform t.refuse('signer un état des lieux daté d''après-demain', format('select public.edl_signer(%L, %L, ''sur_place'', null, ''203.0.113.7'', ''Test'', %L)', e_futur, p_futur, a));
  perform t.egal('aucune signature enregistrée', (select count(*)::text from public.edl_signatures where edl_id = e_futur), '0');
  perform public.edl_signer(e_jour, p_mandataire, 'sur_place', null, '203.0.113.7', 'Test', a);
  perform t.egal('daté d''aujourd''hui : le mandataire signe pour le bailleur', (select count(*)::text from public.edl_signatures where edl_id = e_jour), '1');
end $$;

rollback;
\echo TOUS LES TESTS DE CONFORMITÉ PASSENT
