-- Statistiques des robots : reconnaissance, compteurs, accès réservé. Une transaction, annulée à la fin.
\set ON_ERROR_STOP on
begin;
create schema t;
grant usage on schema t to anon, authenticated, service_role;
create function t.egal(p_nom text, p_obtenu text, p_attendu text) returns void language plpgsql as $$
begin
  if p_obtenu is distinct from p_attendu then raise exception 'ÉCHEC : « % » : obtenu %, attendu %', p_nom, p_obtenu, p_attendu; end if;
  raise notice 'ok   % = %', p_nom, p_obtenu;
end $$;

do $$
declare u uuid := gen_random_uuid();
begin
  -- Le site appelle sans compte.
  perform set_config('role', 'anon', true);
  perform public.visite_robot('Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)', '/');
  perform public.visite_robot('Mozilla/5.0 (compatible; GPTBot/1.2)', '/?utm=x');
  perform public.visite_robot('Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot', '/guides/etat-des-lieux/');
  perform public.visite_robot('Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)', '/guides/');
  perform public.visite_robot('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', '/');
  perform public.visite_robot('facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)', '/signer/abc');
  perform public.visite_robot('Mozilla/5.0 (compatible; TrucBot/0.1)', '/cgv/');
  -- Ce qui n'est pas un robot, ou pas une adresse du site, n'est pas compté.
  perform public.visite_robot('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1', '/');
  perform public.visite_robot('GPTBot', 'https://ailleurs.example/');
  perform public.visite_robot('GPTBot', '/<script>');
  perform public.visite_robot(null, '/');
  perform set_config('role', 'postgres', true);

  perform t.egal('visites comptées', (select sum(nombre)::text from public.visites_robots), '7');
  perform t.egal('GPTBot : deux visites de l''accueil, paramètres retirés', (select nombre::text from public.visites_robots where robot = 'GPTBot' and chemin = '/'), '2');
  perform t.egal('GPTBot entraîne', (select famille || '/' || usage from public.visites_robots where robot = 'GPTBot'), 'ia/entrainement');
  perform t.egal('ChatGPT-User l''emporte sur un motif plus large', (select famille || '/' || usage || '/' || operateur from public.visites_robots where robot = 'ChatGPT-User'), 'ia/a_la_demande/OpenAI');
  perform t.egal('Googlebot est un moteur', (select famille from public.visites_robots where robot = 'Googlebot'), 'moteur');
  perform t.egal('aperçu de lien', (select famille from public.visites_robots where chemin = '/signer/abc'), 'reseau_social');
  perform t.egal('robot inconnu rangé à part', (select robot || '/' || famille from public.visites_robots where chemin = '/cgv/'), 'Robot non répertorié/autre');

  -- Lecture : ni les tables ni les statistiques ne sont ouvertes sans rôle d'administration.
  perform set_config('request.jwt.claim.sub', u::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    -- Selon la base : refus net, ou aucune ligne (règles de lecture sans exception).
    perform t.egal('compteurs invisibles d''un compte ordinaire', (select count(*)::text from public.visites_robots), '0');
  exception when insufficient_privilege then raise notice 'ok   refusé  : lecture directe des compteurs';
  end;
  begin
    perform public.admin_robots(30);
    raise exception 'ÉCHEC : admin_robots aurait dû être refusé';
  exception when insufficient_privilege or raise_exception then
    if sqlerrm like 'ÉCHEC%' then raise; end if;
    raise notice 'ok   refusé  : statistiques sans rôle d''administration';
  end;
  perform set_config('role', 'postgres', true);
end $$;

-- Les statistiques elles-mêmes (le contrôle du rôle est neutralisé le temps de la lecture).
create or replace function private.exiger_admin(p_super boolean default false) returns void language sql as $$ select $$;
do $$
declare s jsonb;
begin
  insert into public.visites_robots (jour, robot, operateur, famille, usage, chemin, nombre)
  values ((now() at time zone 'Europe/Paris')::date - 10, 'GPTBot', 'OpenAI', 'ia', 'entrainement', '/', 5);
  s := public.admin_robots(7);
  perform t.egal('7 jours : total', s->>'total', '7');
  perform t.egal('7 jours : période précédente', s->>'precedent', '5');
  perform t.egal('7 jours : IA', s->'familles'->>'ia', '4');
  perform t.egal('7 jours : IA à la demande', s->'usages'->>'a_la_demande', '1');
  perform t.egal('7 jours : premier robot', s->'robots'->0->>'robot', 'GPTBot');
  perform t.egal('7 jours : page la plus lue par les IA', s->'pages_ia'->0->>'chemin', '/');
  perform t.egal('7 jours : OpenAI en tête des opérateurs', s->'operateurs_ia'->0->>'operateur', 'OpenAI');
  perform t.egal('30 jours : total', public.admin_robots(30)->>'total', '12');
  perform t.egal('période inconnue : 30 jours', public.admin_robots(12)->>'jours', '30');
  perform t.egal('année', public.admin_robots(365)->>'jours', '365');
end $$;
rollback;
\echo TOUS LES TESTS ROBOTS PASSENT
