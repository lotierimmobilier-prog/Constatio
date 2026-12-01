-- =============================================================================
-- Constatio — 29 : copies allégées des photos, pour le document
-- -----------------------------------------------------------------------------
-- Un état des lieux de 208 photos (74 Mo) dépassait la mémoire de la fonction qui
-- fabrique le document : il restait « terminé » sans document. Le document porte
-- désormais une copie allégée de chaque photo, déposée par l'application dans
--   {organisation}/{edl}/doc/{id de la photo}.jpg
-- Les originaux ne changent pas : ils restent la pièce conservée, avec leur empreinte.
--
-- Dépôt : par un membre du compte, pour une photo qui existe bien dans cet état des
-- lieux, tant qu'il n'est pas signé (un état des lieux « terminé » dont le document
-- a échoué doit pouvoir être relancé). Ni remplacement ni retrait : pas de règle
-- UPDATE ni DELETE.
-- =============================================================================
create policy edl_photos_document_depot on storage.objects for insert to authenticated
  with check (
    bucket_id = 'edl'
    and (storage.foldername(name))[3] = 'doc'
    and private.est_membre(private.uuid_ou_null((storage.foldername(name))[1]))
    and exists (
      select 1 from public.edl e join public.edl_photos p on p.edl_id = e.id
      where e.id = private.uuid_ou_null((storage.foldername(name))[2])
        and e.organisation_id = private.uuid_ou_null((storage.foldername(name))[1])
        and e.statut <> 'signe'
        and split_part(name, '/', 4) = p.id::text || '.jpg'
    )
  );
