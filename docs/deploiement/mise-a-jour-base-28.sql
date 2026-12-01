-- Constatio : mise à jour de la base n° 28 (conformité : mandataire professionnel, clés à la sortie, date des photos, date de signature).
begin;
-- =============================================================================
-- Constatio — 28 : conformité (lot 1 des corrections du test complet)
-- -----------------------------------------------------------------------------
-- Tout est ajouté, rien n'est modifié ni supprimé : les états des lieux existants, signés ou non,
-- restent tels quels (les nouvelles colonnes y sont vides).
--   * Mandataire professionnel : SIRET, numéro de carte professionnelle et CCI de délivrance,
--     portés par la partie elle-même (le document signé ne dépend pas du compte par la suite).
--   * Clés à la sortie : chaque clé reprise de l'entrée garde le nombre remis à l'entrée ;
--     « nombre » devient alors le nombre restitué.
--   * Photos : d'où vient la date affichée (prise sur place, lue dans le fichier, ou date d'import).
--   * Signature : un état des lieux daté dans le futur ne se signe pas.
-- =============================================================================
alter table public.edl_parties
  add column siret            text,
  add column carte_pro_numero text,
  add column carte_pro_cci    text,
  -- Société (ou autre personne morale) : pas de prénom attendu. Vide : non précisé (parties antérieures à cette règle).
  add column personne_morale  boolean;

alter table public.edl_cles
  add column origine_id    uuid references public.edl_cles (id) on delete set null,
  add column nombre_entree smallint check (nombre_entree >= 0);

-- « prise » : photographiée sur place à l'instant ; « exif » : date de prise de vue lue dans le fichier ;
-- « import » : fichier sans date de prise de vue, la date est celle de l'import. Vide : photo antérieure à cette règle.
alter table public.edl_photos add column date_source text check (date_source in ('prise', 'exif', 'import'));

/** On ne signe pas aujourd'hui un état des lieux daté de demain (date lue à l'heure de Paris). */
create function private.controle_date_signature() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_date timestamptz;
begin
  select date_edl into v_date from public.edl where id = new.edl_id;
  if (v_date at time zone 'Europe/Paris')::date > (now() at time zone 'Europe/Paris')::date then
    raise exception 'Cet état des lieux est daté du % : il ne peut pas être signé avant ce jour. Corrigez sa date ou attendez.', to_char(v_date at time zone 'Europe/Paris', 'DD/MM/YYYY')
      using errcode = 'CS003';
  end if;
  return new;
end $$;
create trigger edl_signatures_date before insert on public.edl_signatures
  for each row execute function private.controle_date_signature();
commit;
