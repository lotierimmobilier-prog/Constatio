-- =============================================================================
-- Constatio — 30 : un document de plus de 8 Mo peut être déposé
-- -----------------------------------------------------------------------------
-- Le dossier « edl » refusait tout fichier de plus de 8 Mo. C'est assez pour une
-- photo, pas pour le document d'un état des lieux de 200 photos (18 Mo, même avec
-- les copies allégées) : il restait « terminé » sans document. La limite passe à
-- 50 Mo, le plafond du service. Les photos restent réduites par l'application
-- avant envoi (environ 350 Ko).
-- =============================================================================
update storage.buckets set file_size_limit = 52428800 where id = 'edl';
