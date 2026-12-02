-- =============================================================================
-- Constatio — 32 : le lien de signature n'a plus de limite de durée
-- -----------------------------------------------------------------------------
-- Demande de Jérôme (2 décembre 2026) : un signataire qui ouvre son lien après sept jours
-- ne doit pas être bloqué. Le lien reste valable jusqu'à la signature de la personne
-- (ses liens sont alors retirés) ou jusqu'à la réouverture de l'état des lieux (qui les
-- retire tous). Les liens déjà envoyés et non utilisés sont prolongés de la même façon.
-- =============================================================================
create or replace function public.edl_creer_jeton_signature(p_edl uuid, p_partie uuid, p_jeton_hash text, p_acteur uuid, p_jours integer default 7)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  e public.edl;
  -- Sans limite de durée : la colonne exige une date, on la place à dix ans. « p_jours » n'est plus lu.
  v_fin timestamptz := now() + interval '10 years';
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

update public.edl_jetons set expire_le = created_at + interval '10 years' where usage = 'signature' and utilise_le is null;
