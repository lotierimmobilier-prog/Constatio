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
  org_a2 uuid := gen_random_uuid();
  x1 uuid := gen_random_uuid(); x2 uuid := gen_random_uuid(); x3 uuid := gen_random_uuid(); x4 uuid := gen_random_uuid(); x5 uuid := gen_random_uuid(); x6 uuid := gen_random_uuid();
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

  -- ── Améliorations (migration 26) ─────────────────────────────────────────────────────────────────────
  -- Titulaire de plusieurs comptes : il choisit lequel relier, lequel délier -----------------------------
  perform t.role('postgres');
  insert into public.organisations (id, nom) values (org_a2, 'ZZREC SCI des Balances');
  insert into public.organisation_membres (organisation_id, user_id, role) values (org_a2, a, 'proprietaire');
  perform t.connecter(a);
  perform t.egal('A voit ses deux comptes, aucun relié', (select string_agg((x ->> 'nom') || ':' || coalesce(x ->> 'relie_a', 'non'), ' | ' order by x ->> 'nom') from jsonb_array_elements(public.quittancio_comptes()) x),
    (select string_agg(nom || ':non', ' | ' order by nom) from public.organisations where id in (org_a, org_a2)));
  perform t.connecter(c);
  perform t.egal('C ne voit que son compte', jsonb_array_length(public.quittancio_comptes())::text, '1');
  perform t.egal('C ne voit pas les comptes de A', ((public.quittancio_comptes())::text like '%Balances%')::text, 'false');
  perform t.role('anon');
  perform t.refuse('un visiteur ne liste aucun compte', 'select public.quittancio_comptes()');
  perform t.role('service_role');
  perform t.refuse('un collaborateur ne relie pas le second compte', format('select public.quittancio_relier_enregistrer(%L, %L, ''zzrec-c@example.test'', ''X'')', org_a2, c));
  perform public.quittancio_relier_enregistrer(org_a, a, 'zzrec-a@example.test', 'Agence ZZREC');
  perform public.quittancio_relier_enregistrer(org_a2, a, 'zzrec-a@example.test', 'SCI ZZREC');
  perform t.connecter(a);
  perform t.egal('les deux comptes sont reliés, chacun à son compte Quittancio',
    (select string_agg(x ->> 'relie_a', ',' order by x ->> 'relie_a') from jsonb_array_elements(public.quittancio_comptes()) x), 'Agence ZZREC,SCI ZZREC');
  perform t.refuse('deux comptes reliés : délier sans dire lequel', 'select public.quittancio_delier()');
  perform t.refuse('délier le compte d''un autre', format('select public.quittancio_delier(%L)', org_c));
  perform public.quittancio_delier(org_a2);
  perform t.egal('seul le compte choisi est délié', (select string_agg(nom_compte, ',') from public.liaison_quittancio), 'Agence ZZREC');
  perform t.egal('un seul compte relié : délier sans préciser reste possible', (select count(*)::text from public.liaison_quittancio where organisation_id = org_a), '1');

  -- Suivi : nombre d'envois par issue, sans aucun contenu ---------------------------------------------------
  perform t.role('postgres');
  insert into public.edl (id, organisation_id, logement_id, type) select g, org_a, log_a, 'entrant' from unnest(array[x1, x2, x3, x4, x5, x6]) g;
  insert into public.quittancio_envois (edl_id, organisation_id, message_id, statut, resultat, motif, octets, essai, termine_le, note) values
    (x1, org_a, 'constatio-edl-termine-' || x1, 'envoye',    'recu',   null,             812000,  false, now(), null),
    (x2, org_a, 'constatio-edl-termine-' || x2, 'envoye',    'refuse', null,             900000,  false, now(), 'Quittancio a refusé le document (visible chez le bailleur)'),
    (x3, org_a, 'constatio-edl-termine-' || x3, 'envoye',    'ignore', null,             700000,  true,  now(), 'message d’essai : Quittancio l’a contrôlé sans le ranger'),
    (x4, org_a, 'constatio-edl-termine-' || x4, 'attente',   null,     'inconnu',        650000,  false, null,  'compte pas encore relié chez Quittancio : nouvel essai'),
    (x5, org_a, 'constatio-edl-termine-' || x5, 'abandonne', null,     'pdf_trop_lourd', 3145728, false, now(), 'non envoyé : le PDF signé pèse 3,0 Mo (3145728 octets), la limite est de 2,0 Mo'),
    (x6, org_a, 'constatio-edl-termine-' || x6, 'envoye',    'deja',   null,             812000,  false, now(), null);
  perform set_config('t.x1', (select id::text from public.quittancio_envois where edl_id = x1), false);
  perform set_config('t.x5', (select id::text from public.quittancio_envois where edl_id = x5), false);
  perform set_config('t.e2', (select id::text from public.quittancio_envois where edl_id = e2), false);
  perform t.refuse('motif inventé', format('update public.quittancio_envois set motif = ''autre'' where edl_id = %L', x4));
  perform t.refuse('taille négative', format('update public.quittancio_envois set octets = -1 where edl_id = %L', x4));
  perform t.connecter(a);
  perform t.refuse('un client lit les compteurs', 'select public.admin_quittancio()');
  perform t.connecter(b);
  perform t.egal('compteurs par issue', (select format('reçus %s, déjà %s, refusés %s, essais %s, inconnus %s, abandonnés %s, en attente %s, trop lourds %s',
      k ->> 'recus', k ->> 'deja_recus', k ->> 'refuses', k ->> 'essais', k ->> 'inconnus', k ->> 'abandonnes', k ->> 'en_attente', k ->> 'trop_lourds') from (select public.admin_quittancio() -> 'compteurs' k) s),
    'reçus 1, déjà 1, refusés 1, essais 1, inconnus 1, abandonnés 2, en attente 1, trop lourds 1');
  perform t.egal('le suivi enrichi ne porte toujours aucun nom ni adresse', ((public.admin_quittancio())::text ~* '(Balances|Marty|Vidal|zzrec-a|Béziers|34500)')::text, 'false');
  perform t.egal('la taille du PDF trop lourd est gardée', (select (x ->> 'motif') || ' ' || (x ->> 'octets') from jsonb_array_elements(public.admin_quittancio() -> 'a_renvoyer') x where x ->> 'id' = current_setting('t.x5')), 'pdf_trop_lourd 3145728');
  perform t.egal('un envoi arrêté par déliaison ne se propose pas au renvoi', (select count(*)::text from jsonb_array_elements(public.admin_quittancio() -> 'a_renvoyer') x where x ->> 'motif' = 'liaison_retiree'), '0');

  -- Limite de taille du PDF : super administrateur, entre 1 et 20 Mo ------------------------------------------
  perform t.egal('limite par défaut : 2 Mo', (public.admin_quittancio() ->> 'pdf_max_octets'), '2097152');
  perform t.refuse('limite trop basse', 'select public.admin_quittancio_limite(0.5)');
  perform t.refuse('limite trop haute', 'select public.admin_quittancio_limite(50)');
  perform t.connecter(a);
  perform t.refuse('un client règle la limite', 'select public.admin_quittancio_limite(4)');
  perform t.connecter(b);
  perform t.egal('limite relevée à 4 Mo', public.admin_quittancio_limite(4)::text, '4194304');
  perform t.role('service_role');
  perform t.egal('le serveur lit la limite réglée', public.cles_quittancio() ->> 'pdf_max_octets', '4194304');
  perform t.role('postgres');
  update public.parametres set valeur = '"n''importe quoi"' where cle = 'quittancio_pdf_max_octets';
  perform t.role('service_role');
  perform t.egal('réglage abîmé : retour à 2 Mo', public.cles_quittancio() ->> 'pdf_max_octets', '2097152');
  perform t.role('postgres');
  update public.parametres set valeur = '999999999' where cle = 'quittancio_pdf_max_octets';
  perform t.role('service_role');
  perform t.egal('réglage démesuré : plafonné à 20 Mo', public.cles_quittancio() ->> 'pdf_max_octets', '20971520');

  -- Renvoi manuel d'un envoi arrêté ---------------------------------------------------------------------------
  perform t.connecter(a);
  perform t.refuse('un client relance un envoi', format('select public.admin_quittancio_renvoyer(%L)', current_setting('t.x5')));
  perform t.connecter(b);
  perform t.refuse('envoi introuvable', format('select public.admin_quittancio_renvoyer(%L)', gen_random_uuid()));
  perform t.refuse('un envoi déjà reçu ne se relance pas', format('select public.admin_quittancio_renvoyer(%L)', current_setting('t.x1')));
  perform t.refuse('état des lieux pas signé : rien à renvoyer', format('select public.admin_quittancio_renvoyer(%L)', current_setting('t.x5')));
  perform t.egal('état des lieux signé et compte relié : relancé', public.admin_quittancio_renvoyer(current_setting('t.e2')::uuid), 'attente');
  perform t.role('service_role');
  perform t.egal('la ligne repart de zéro, sans perdre son identifiant',
    (select statut || ' ' || echecs || ' ' || relances || ' ' || coalesce(motif, 'aucun') || ' ' || (relance_le is not null) || ' ' || message_id from public.quittancio_envois where edl_id = e2),
    'attente 0 1 aucun true constatio-edl-termine-' || e2);
  perform t.connecter(b);
  perform t.egal('le renvoi est tracé dans le journal de l''administration', ((public.admin_journal_lire(50))::text like '%quittancio.renvoi%')::text, 'true');
  perform t.refuse('un envoi reparti ne se relance pas deux fois', format('select public.admin_quittancio_renvoyer(%L)', current_setting('t.e2')));
  -- Compte délié entre-temps : plus rien à renvoyer.
  perform t.role('postgres');
  update public.quittancio_envois set statut = 'abandonne', motif = 'echec', termine_le = now() where edl_id = e2;
  perform t.connecter(a);
  perform public.quittancio_delier();
  perform t.connecter(b);
  perform t.refuse('compte délié : rien à renvoyer', format('select public.admin_quittancio_renvoyer(%L)', current_setting('t.e2')));

  -- Purge d'un état des lieux : la file part avec lui ----------------------------------------------------
  perform t.role('service_role');
  perform set_config('app.purge', 'on', true);
  perform t.lignes('purge d''un EDL signé', format('delete from public.edl where id = %L', e2), 1);
  perform t.egal('purge : la file est emportée', (select count(*)::text from public.quittancio_envois where edl_id = e2), '0');
end $$;

rollback;
\echo TOUS LES TESTS QUITTANCIO PASSENT
