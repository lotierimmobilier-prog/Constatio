-- Constatio → Signabail : mise en file de l'état des lieux signé, réglages, accès.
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
  a uuid := '00000000-0000-4000-a000-00000000000a';  -- client relié à Signabail
  b uuid := '00000000-0000-4000-a000-00000000000b';  -- super administrateur de la plateforme
  c uuid := '00000000-0000-4000-a000-00000000000c';  -- client non relié
  org_a uuid; org_c uuid;
  log_a uuid := gen_random_uuid(); log_c uuid := gen_random_uuid();
  e_bail uuid := gen_random_uuid(); e_libre uuid := gen_random_uuid(); e_sortie uuid := gen_random_uuid(); e_c uuid := gen_random_uuid();
  s1 text := repeat('a', 64);
  v_edl uuid; v_org uuid; v_user uuid; v_bailleur uuid;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (a, 'zzrec-a@example.test', '{"nom":"ZZREC Vidal"}'), (b, 'zzrec-b@example.test', '{"nom":"ZZREC Admin"}'), (c, 'zzrec-c@example.test', '{"nom":"ZZREC Tiers"}');
  select organisation_id into org_a from public.organisation_membres where user_id = a;
  select organisation_id into org_c from public.organisation_membres where user_id = c;
  perform public.admin_designer('zzrec-b@example.test', 'superadmin');
  update public.organisations set signabail_compte_id = 'ws_zzrec_a' where id = org_a;

  -- Réglages : le serveur seul lit le secret ; l'adresse a une valeur par défaut -----------------------
  perform t.connecter(a);
  perform t.refuse('un client lit les réglages d''envoi', 'select public.cles_signabail_retour()');
  perform t.refuse('un client change l''adresse de Signabail', $q$select public.admin_signabail_adresse('https://pirate.example/api')$q$);
  perform t.refuse('un client lit le suivi', 'select public.admin_signabail_envois()');
  perform t.refuse('un client lit la file', 'select * from public.signabail_envois');
  perform t.role('service_role');
  perform t.egal('adresse par défaut', public.cles_signabail_retour() ->> 'url', 'https://signabail.fr/api/constatio/edl');
  perform t.egal('pas de secret : rien ne partira', coalesce(public.cles_signabail_retour() ->> 'secret', 'aucun'), 'aucun');
  perform t.connecter(b);
  perform t.refuse('adresse en clair (http)', $q$select public.admin_signabail_adresse('http://signabail.example/api')$q$);
  perform t.refuse('adresse avec paramètre', $q$select public.admin_signabail_adresse('https://signabail.example/api?x=1')$q$);
  perform t.egal('adresse réglée, sans barre finale', public.admin_signabail_adresse(' https://signabail.example/api/constatio/edl/ '), 'https://signabail.example/api/constatio/edl');
  perform public.admin_definir_cle('signabail_secret', 'ZZREC0123456789abcdefghijklmnopqrstuv');
  perform t.role('service_role');
  perform t.egal('le serveur lit l''adresse réglée', public.cles_signabail_retour() ->> 'url', 'https://signabail.example/api/constatio/edl');
  perform t.egal('le même secret que dans l''autre sens', public.cles_signabail_retour() ->> 'secret', public.cle_signabail());

  -- Quatre états des lieux : né d'un bail, sans bail, sortie de l'entrée née d'un bail, autre compte ------
  perform t.connecter(a);
  insert into public.logements (id, organisation_id, libelle, adresse, code_postal, ville) values (log_a, org_a, 'ZZREC T2', '12 rue des Balances', '34500', 'Béziers');
  insert into public.edl (id, organisation_id, logement_id, type, signabail_bail_id) values (e_bail, org_a, log_a, 'entrant', 'bail_zzrec_1');
  insert into public.edl (id, organisation_id, logement_id, type) values (e_libre, org_a, log_a, 'entrant');
  insert into public.edl (id, organisation_id, logement_id, type, entree_id) values (e_sortie, org_a, log_a, 'sortant', e_bail);
  perform t.connecter(c);
  insert into public.logements (id, organisation_id, libelle, adresse, code_postal, ville) values (log_c, org_c, 'ZZREC C', '1 rue du Test', '75001', 'Paris');
  insert into public.edl (id, organisation_id, logement_id, type, signabail_bail_id) values (e_c, org_c, log_c, 'entrant', 'bail_zzrec_9');
  perform t.role('service_role');
  insert into public.credit_lots (organisation_id, origine, quantite, restant, expire_le, reference) values
    (org_a, 'achat', 5, 5, now() + interval '1 year', 'stripe:pi_ZZREC_S'), (org_c, 'achat', 1, 1, now() + interval '1 year', 'stripe:pi_ZZREC_T');
  for v_edl, v_org, v_user in select * from (values (e_bail, org_a, a), (e_libre, org_a, a), (e_sortie, org_a, a), (e_c, org_c, c)) x loop
    v_bailleur := gen_random_uuid();
    perform t.connecter(v_user);
    insert into public.edl_parties (id, edl_id, role, nom, user_id) values (v_bailleur, v_edl, 'bailleur', 'ZZREC Bailleur', v_user);
    perform public.edl_finaliser(v_edl);
    perform t.role('service_role');
    perform public.edl_deposer_pdf(v_edl, v_org || '/' || v_edl || '/pdf/a.pdf', s1, v_user, 3, 1000);
    perform public.edl_signer(v_edl, v_bailleur, 'sur_place', null, '203.0.113.7', 'Test', v_user);
    perform public.edl_cloturer_signatures(v_edl, v_org || '/' || v_edl || '/pdf/s.pdf', repeat('b', 64));
  end loop;
  perform t.role('service_role');
  perform t.egal('né d''un bail, compte relié : mis en file', (select statut || ' ' || compte_id || ' ' || bail_id || ' ' || message_id from public.signabail_envois where edl_id = e_bail), 'attente ws_zzrec_a bail_zzrec_1 constatio-edl-signe-' || e_bail);
  perform t.egal('sans bail Signabail : rien', (select count(*)::text from public.signabail_envois where edl_id = e_libre), '0');
  perform t.egal('la sortie hérite du bail de son entrée', (select bail_id from public.signabail_envois where edl_id = e_sortie), 'bail_zzrec_1');
  perform t.egal('compte non relié à Signabail : rien', (select count(*)::text from public.signabail_envois where organisation_id = org_c), '0');
  perform t.refuse('deux messages pour le même état des lieux', format('insert into public.signabail_envois (edl_id, organisation_id, compte_id, bail_id, message_id) values (%L, %L, ''x'', ''y'', %L)', e_bail, org_a, 'constatio-edl-signe-' || e_bail));
  perform t.refuse('résultat inventé', format('update public.signabail_envois set resultat = ''gagne'' where edl_id = %L', e_bail));

  -- Suivi : des nombres, aucun contenu ---------------------------------------------------------------------
  update public.signabail_envois set statut = 'envoye', resultat = 'recu', termine_le = now() where edl_id = e_bail;
  perform t.connecter(b);
  perform t.egal('suivi : un reçu, un en attente', (select (k ->> 'recus') || ' ' || (k ->> 'en_attente') || ' ' || (k ->> 'abandonnes') from (select public.admin_signabail_envois() -> 'compteurs' k) s), '1 1 0');
  perform t.egal('le suivi dit si le secret est réglé, sans le montrer', (public.admin_signabail_envois() ->> 'secret_regle') || ' ' || ((public.admin_signabail_envois())::text like '%ZZREC0123456789%')::text, 'true false');
  perform t.egal('le suivi ne porte ni nom, ni adresse de logement, ni bail', ((public.admin_signabail_envois())::text ~* '(Balances|Béziers|ZZREC Bailleur|bail_zzrec|ws_zzrec)')::text, 'false');

  -- Purge d'un état des lieux : la file part avec lui -----------------------------------------------------------
  perform t.role('service_role');
  perform set_config('app.purge', 'on', true);
  perform t.lignes('purge d''un EDL signé', format('delete from public.edl where id = %L', e_sortie), 1);
  perform t.egal('purge : la file est emportée', (select count(*)::text from public.signabail_envois where edl_id = e_sortie), '0');
end $$;

rollback;
\echo TOUS LES TESTS SIGNABAIL (RETOUR) PASSENT
