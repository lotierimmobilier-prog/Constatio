-- =============================================================================
-- Constatio — 31 : demander un nouveau lien de signature n'annule plus le précédent
-- -----------------------------------------------------------------------------
-- Chaque appui sur « Signer à distance » créait un lien et annulait le précédent. Un
-- double appui, ou une réponse perdue sur un réseau faible (le lien est créé mais
-- l'écran affiche « Pas de réseau », on réessaie), annulait donc le lien que l'on venait
-- d'envoyer : le signataire lisait « Ce lien n'est plus valable ».
-- Désormais les liens non utilisés d'une personne restent valables jusqu'à leur échéance
-- (sept jours) ou jusqu'à sa signature ; cinq au plus par personne.
-- =============================================================================
create or replace function public.edl_creer_jeton_signature(p_edl uuid, p_partie uuid, p_jeton_hash text, p_acteur uuid, p_jours integer default 7)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  e public.edl;
  v_fin timestamptz := now() + make_interval(days => least(greatest(p_jours, 1), 30));
begin
  select * into e from public.edl where id = p_edl for update;
  if not found or e.statut <> 'termine' or e.pdf_sha256 is null then
    raise exception 'Le document définitif doit être généré avant d''envoyer un lien.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.edl_parties where id = p_partie and edl_id = p_edl and doit_signer) then
    raise exception 'Cette personne n''a pas à signer cet état des lieux.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.edl_signatures where partie_id = p_partie) then
    raise exception 'Cette personne a déjà signé.' using errcode = 'CS001';
  end if;
  -- Un nouveau lien n'annule plus les précédents : on ne retire que les liens expirés, et on n'en garde
  -- que les cinq plus récents (le sixième chasse le plus ancien).
  delete from public.edl_jetons where partie_id = p_partie and usage = 'signature' and utilise_le is null and expire_le < now();
  delete from public.edl_jetons where id in (
    select id from public.edl_jetons where partie_id = p_partie and usage = 'signature' and utilise_le is null
    order by created_at desc offset 4);
  -- Heure réelle de création (et non celle du début de la transaction) : c'est elle qui range les liens.
  insert into public.edl_jetons (edl_id, partie_id, usage, jeton_hash, expire_le, created_at) values (p_edl, p_partie, 'signature', p_jeton_hash, v_fin, clock_timestamp());
  insert into public.edl_journal (edl_id, evenement, acteur_id, details)
  values (p_edl, 'lien_cree', p_acteur, jsonb_build_object('partie', p_partie, 'expire_le', v_fin));
  return v_fin;
end $$;

-- Une fois la personne signée, ses autres liens en attente ne servent plus à rien : on les retire.
create function private.retirer_liens_apres_signature() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.edl_jetons where partie_id = new.partie_id and usage = 'signature' and utilise_le is null;
  return new;
end $$;
create trigger edl_signatures_liens after insert on public.edl_signatures
  for each row execute function private.retirer_liens_apres_signature();
