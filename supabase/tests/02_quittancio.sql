-- Liaison Quittancio : clés de service, relier / délier, mise en file à la signature, accès.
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
  a uuid := '00000000-0000-4000-a000-00000000000a';  -- titulaire, relie son compte
  b uuid := '00000000-0000-4000-a000-00000000000b';  -- autre client, super administrateur de la plateforme
  c uuid := '00000000-0000-4000-a000-00000000000c';  -- autre client, jamais relié
  org_a uuid; org_b uuid; org_c uuid;
  log_a uuid := gen_random_uuid(); log_c uuid := gen_random_uuid();
  e1 uuid := gen_random_uuid(); e2 uuid := gen_random_uuid(); ec uuid := gen_random_uuid();
  p_bail uuid := gen_random_uuid(); p_loc uuid := gen_random_uuid(); p_bail2 uuid := gen_random_uuid(); p_loc2 uuid := gen_random_uuid();
  pc_bail uuid := gen_random_uuid(); pc_loc uuid := gen_random_uuid();
  s1 text := repeat('a', 64);
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (a, 'zzrec-a@example.test', '{"nom":"ZZREC Vidal"}'),
    (b, 'zzrec-b@example.test', '{"nom":"ZZREC Admin"}'),
    (c, 'zzrec-c@example.test', '{"nom":"ZZREC Tiers"}');
  select organisation_id into org_a from public.organisation_membres where user_id = a;
  select organisation_id into org_b from public.organisation_membres where user_id = b;
  select organisation_id into org_c from public.organisation_membres where user_id = c;
  perform public.admin_designer('zzrec-b@example.test', 'superadmin');

  -- Clés de service : super administrateur seulement, forme contrôlée, jamais relues ------------
  perform t.connecter(a);
  perform t.refuse('un client règle l''adresse de Quittancio', $q$select public.admin_definir_cle('quittancio_url', 'https://quittancio.example/api/liaison')$q$);
  perform t.refuse('un client règle le secret', $q$select public.admin_definir_cle('quittancio_secret', 'abcdefghijklmnopqrstuvwxyz0123456789')$q$);
  perform t.refuse('un client lit les clés de Quittancio', 'select public.cles_quittancio()');
  perform t.connecter(b);
  perform t.refuse('adresse en clair (http)', $q$select public.admin_definir_cle('quittancio_url', 'http://quittancio.example/api/liaison')$q$);
  perform t.refuse('adresse avec espace', $q$select public.admin_definir_cle('quittancio_url', 'https://quittancio.example/api liaison')$q$);
  perform t.refuse('secret trop court', $q$select public.admin_definir_cle('quittancio_secret', 'court')$q$);
  perform public.admin_definir_cle('quittancio_url', ' https://quittancio.example/api/liaison ');
  perform public.admin_definir_cle('quittancio_secret', 'ZZREC0123456789abcdefghijklmnopqrstuv');
  perform public.admin_definir_cle('signabail_secret', 'SIGNABAIL0123456789abcdefghijklmnopqr');
  perform t.egal('l''adresse se relit, le secret par sa fin seulement',
    (select string_agg(nom || ':' || fin, ' ' order by nom) from public.admin_cles() where nom like 'quittancio%'), 'quittancio_secret:stuv quittancio_url:https://quittancio.example/api/liaison');
  perform t.egal('les clés précédentes sont toujours réglables', (select count(*)::text from public.admin_cles() where nom = 'signabail_secret'), '1');
  perform t.egal('le journal ne garde pas le secret', ((public.admin_journal_lire(50))::text like '%ZZREC0123456789%')::text, 'false');
  perform t.refuse('même le super administrateur ne relit pas une clé', 'select valeur from private.cles_service');
  perform t.role('service_role');
  perform t.egal('le serveur reçoit l''adresse', public.cles_quittancio() ->> 'url', 'https://quittancio.example/api/liaison');
  perform t.egal('le serveur reçoit le secret', public.cles_quittancio() ->> 'secret', 'ZZREC0123456789abcdefghijklmnopqrstuv');
  perform t.egal('mode test par défaut', public.cles_quittancio() ->> 'mode_test', 'true');

  -- Avant liaison : un état des lieux signé ne se met pas en file ----------------------------------
  perform t.connecter(a);
  insert into public.logements (id, organisation_id, libelle, adresse, code_postal, ville) values (log_a, org_a, 'ZZREC T2', '12 rue des Balances', '34500', 'Béziers');
  insert into public.edl (id, organisation_id, logement_id, type) values (e1, org_a, log_a, 'entrant'), (e2, org_a, log_a, 'sortant');
  insert into public.edl_parties (id, edl_id, role, nom, user_id) values (p_bail, e1, 'bailleur', 'ZZREC Vidal', a);
  insert into public.edl_parties (id, edl_id, role, prenom, nom) values (p_loc, e1, 'locataire', 'Hugo', 'ZZREC Marty');
  insert into public.edl_parties (id, edl_id, role, nom, user_id) values (p_bail2, e2, 'bailleur', 'ZZREC Vidal', a);
  insert into public.edl_parties (id, edl_id, role, prenom, nom) values (p_loc2, e2, 'locataire', 'Hugo', 'ZZREC Marty');
  perform t.role('service_role');
  insert into public.credit_lots (organisation_id, origine, quantite, restant, expire_le, reference) values (org_a, 'achat', 5, 5, now() + interval '1 year', 'stripe:pi_ZZREC_Q');
  perform t.connecter(a);
  perform public.edl_finaliser(e1);
  perform public.edl_finaliser(e2);
  perform t.role('service_role');
  perform public.edl_deposer_pdf(e1, org_a || '/' || e1 || '/pdf/a.pdf', s1, a, 3, 1000);
  perform public.edl_deposer_pdf(e2, org_a || '/' || e2 || '/pdf/a.pdf', s1, a, 3, 1000);
  perform public.edl_signer(e1, p_bail, 'sur_place', null, '203.0.113.7', 'Test', a);
  perform public.edl_signer(e1, p_loc, 'sur_place', null, '203.0.113.7', 'Test', a);
  perform public.edl_cloturer_signatures(e1, org_a || '/' || e1 || '/pdf/s.pdf', repeat('b', 64));
  perform t.egal('compte non relié : rien en file', (select count(*)::text from public.quittancio_envois), '0');

  -- Relier : le titulaire seulement (la fonction serveur vérifie, la base aussi) ---------------------
  perform t.refuse('un autre client relie le compte de A', format('select public.quittancio_relier_enregistrer(%L, %L, ''zzrec-c@example.test'', ''Agence'')', org_a, c));
  perform t.connecter(a);
  perform t.refuse('un client appelle la fonction serveur', format('select public.quittancio_relier_enregistrer(%L, %L, ''zzrec-a@example.test'', ''Agence'')', org_a, a));
  perform t.refuse('A écrit la liaison directement', format('insert into public.liaison_quittancio (organisation_id, email, nom_compte) values (%L, ''x@example.test'', ''X'')', org_a));
  perform t.role('service_role');
  perform public.quittancio_relier_refuse(org_a, a, 'code');
  perform public.quittancio_relier_enregistrer(org_a, a, 'ZZREC-A@example.test', 'Agence ZZREC');
  perform t.egal('liaison mémorisée', (select nom_compte || ' ' || email from public.liaison_quittancio where organisation_id = org_a), 'Agence ZZREC zzrec-a@example.test');
  perform t.connecter(a);
  perform t.egal('A voit « relié à »', (select nom_compte from public.liaison_quittancio), 'Agence ZZREC');
  perform t.refuse('A lit l''adresse mémorisée', 'select email from public.liaison_quittancio');
  perform t.connecter(c);
  perform t.lignes('un autre client ne voit pas la liaison de A', 'select organisation_id from public.liaison_quittancio', 0);
  perform t.refuse('un client lit le journal', 'select * from public.quittancio_journal');
  perform t.refuse('un client lit la file', 'select * from public.quittancio_envois');

  -- Signature d'un état des lieux, compte relié : une ligne en file, une seule ------------------------
  perform t.role('service_role');
  perform public.edl_signer(e2, p_bail2, 'sur_place', null, '203.0.113.7', 'Test', a);
  perform public.edl_signer(e2, p_loc2, 'sur_place', null, '203.0.113.7', 'Test', a);
  perform public.edl_cloturer_signatures(e2, org_a || '/' || e2 || '/pdf/s.pdf', repeat('b', 64));
  perform t.egal('état des lieux signé : mis en file', (select count(*)::text from public.quittancio_envois where edl_id = e2 and statut = 'attente'), '1');
  perform t.egal('identifiant de message stable', (select message_id from public.quittancio_envois where edl_id = e2), 'constatio-edl-termine-' || e2);
  perform t.refuse('deux messages pour le même état des lieux', format('insert into public.quittancio_envois (edl_id, organisation_id, message_id) values (%L, %L, %L)', e2, org_a, 'constatio-edl-termine-' || e2));
  perform t.egal('l''état des lieux signé avant la liaison n''est pas envoyé', (select count(*)::text from public.quittancio_envois where edl_id = e1), '0');
  update public.quittancio_envois set statut = 'envoye', resultat = 'recu', termine_le = now() where edl_id = e2;
  perform t.refuse('résultat inconnu', format('update public.quittancio_envois set resultat = ''gagne'' where edl_id = %L', e2));

  -- Un autre compte, jamais relié, n'envoie rien ------------------------------------------------------
  perform t.connecter(c);
  insert into public.logements (id, organisation_id, libelle, adresse, code_postal, ville) values (log_c, org_c, 'ZZREC C', '1 rue du Test', '75001', 'Paris');
  insert into public.edl (id, organisation_id, logement_id, type) values (ec, org_c, log_c, 'entrant');
  insert into public.edl_parties (id, edl_id, role, nom, user_id) values (pc_bail, ec, 'bailleur', 'ZZREC Tiers', c);
  perform t.role('service_role');
  insert into public.credit_lots (organisation_id, origine, quantite, restant, expire_le, reference) values (org_c, 'achat', 1, 1, now() + interval '1 year', 'stripe:pi_ZZREC_C');
  perform t.connecter(c);
  perform public.edl_finaliser(ec);
  perform t.role('service_role');
  perform public.edl_deposer_pdf(ec, org_c || '/' || ec || '/pdf/a.pdf', s1, c, 3, 1000);
  perform public.edl_signer(ec, pc_bail, 'sur_place', null, '203.0.113.7', 'Test', c);
  perform public.edl_cloturer_signatures(ec, org_c || '/' || ec || '/pdf/s.pdf', repeat('b', 64));
  perform t.egal('compte jamais relié : rien en file', (select count(*)::text from public.quittancio_envois where organisation_id = org_c), '0');

  -- Délier : le titulaire seulement ; arrête les envois en attente ------------------------------------
  perform t.role('service_role');
  update public.quittancio_envois set statut = 'attente', resultat = null, termine_le = null where edl_id = e2;
  perform t.connecter(c);
  perform t.refuse('un client non relié ne délie rien', 'select public.quittancio_delier()');
  perform t.role('anon');
  perform t.refuse('un visiteur ne délie rien', 'select public.quittancio_delier()');
  perform t.connecter(a);
  perform public.quittancio_delier();
  perform t.lignes('liaison oubliée', 'select 1 from public.liaison_quittancio', 0);
  perform t.role('service_role');
  perform t.egal('envoi en attente arrêté', (select statut || ': ' || note from public.quittancio_envois where edl_id = e2), 'abandonne: liaison retirée par le titulaire');
  perform t.egal('journal : refus, liaison, déliaison', (select string_agg(evenement, ',' order by id) from public.quittancio_journal where organisation_id = org_a), 'liaison.refusee,liaison.etablie,liaison.retiree');
  perform t.refuse('le journal ne se modifie pas', 'update public.quittancio_journal set evenement = ''liaison.retiree''');
  perform t.refuse('le journal ne s''efface pas', 'delete from public.quittancio_journal');

  -- Suivi administrateur : sans contenu ----------------------------------------------------------------
  perform t.connecter(a);
  perform t.refuse('un client lit le suivi', 'select public.admin_quittancio()');
  perform t.connecter(b);
  perform t.egal('le suivi compte les envois', public.admin_quittancio() #>> '{envois,abandonne}', '1');
  perform t.egal('le suivi ne porte aucun nom ni adresse', ((public.admin_quittancio())::text ~* '(Balances|Marty|Vidal|zzrec-a)')::text, 'false');

  -- Purge d'un état des lieux : la file part avec lui ----------------------------------------------------
  perform t.role('service_role');
  perform set_config('app.purge', 'on', true);
  perform t.lignes('purge d''un EDL signé', format('delete from public.edl where id = %L', e2), 1);
  perform t.egal('purge : la file est emportée', (select count(*)::text from public.quittancio_envois where edl_id = e2), '0');
end $$;

rollback;
\echo TOUS LES TESTS QUITTANCIO PASSENT
