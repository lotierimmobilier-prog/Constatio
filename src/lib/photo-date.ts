// Date d'une photo : lue dans le fichier quand elle y est, sinon dite pour ce qu'elle est. Fichier pur, sans dépendance.

/**
 * Date de prise de vue d'un JPEG (EXIF « DateTimeOriginal », à défaut « DateTime »), ou null.
 * L'heure EXIF est une heure locale sans fuseau : elle est lue comme l'heure de l'appareil, sauf si le fichier
 * donne son décalage (« OffsetTimeOriginal »). Fonction pure, sans dépendance.
 */
export function dateExif(octets: Uint8Array): Date | null {
  const v = new DataView(octets.buffer, octets.byteOffset, octets.byteLength);
  if (v.byteLength < 12 || v.getUint16(0) !== 0xffd8) return null;
  let i = 2;
  while (i + 4 <= v.byteLength) {
    if (v.getUint8(i) !== 0xff) return null;
    const marqueur = v.getUint8(i + 1), taille = v.getUint16(i + 2);
    if (marqueur === 0xda || taille < 2) return null;                      // début de l'image : plus de métadonnées après
    if (marqueur === 0xe1 && i + 10 <= v.byteLength && v.getUint32(i + 4) === 0x45786966 && v.getUint16(i + 8) === 0) {
      const base = i + 10, fin = Math.min(i + 2 + taille, v.byteLength);
      if (base + 8 > fin) return null;
      const petit = v.getUint16(base) === 0x4949;
      const u16 = (o: number) => v.getUint16(o, petit), u32 = (o: number) => v.getUint32(o, petit);
      const texte = (o: number, n: number) => { let t = ''; for (let k = 0; k < n && o + k < fin; k++) { const c = v.getUint8(o + k); if (!c) break; t += String.fromCharCode(c); } return t; };
      const lire = (ifd: number, tags: number[]): Record<number, string | number> => {
        const trouve: Record<number, string | number> = {};
        if (ifd + 2 > fin) return trouve;
        const n = u16(ifd);
        for (let k = 0; k < n; k++) {
          const e = ifd + 2 + k * 12;
          if (e + 12 > fin) break;
          const tag = u16(e);
          if (!tags.includes(tag)) continue;
          const type = u16(e + 2), nb = u32(e + 4);
          if (type === 2) trouve[tag] = texte(nb <= 4 ? e + 8 : base + u32(e + 8), nb);
          else if (type === 4) trouve[tag] = u32(e + 8);
        }
        return trouve;
      };
      const ifd0 = lire(base + u32(base + 4), [0x8769, 0x0132]);
      const sous = typeof ifd0[0x8769] === 'number' ? lire(base + (ifd0[0x8769] as number), [0x9003, 0x9011]) : {};
      const brut = (sous[0x9003] ?? ifd0[0x0132]) as string | undefined;
      const m = brut ? /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(brut) : null;
      if (!m) return null;
      const decalage = typeof sous[0x9011] === 'string' && /^[+-]\d{2}:\d{2}$/.test(sous[0x9011] as string) ? (sous[0x9011] as string) : '';
      const d = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${decalage}`);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    i += 2 + taille;
  }
  return null;
}

/**
 * La date à afficher pour une photo, et d'où elle vient :
 *   « exif »   la date de prise de vue écrite dans le fichier (une date dans le futur n'est pas crue) ;
 *   « prise »  photographiée à l'instant, sur place (mode rafale, ou fichier créé il y a moins de deux minutes) ;
 *   « import » fichier sans date de prise de vue : on ne connaît que la date d'import, et on le dit.
 */
export function dateDePhoto(exif: Date | null, o: { surPlace: boolean; modifieLe?: number; maintenant?: number }): { pris_le: string; date_source: 'prise' | 'exif' | 'import' } {
  const maintenant = o.maintenant ?? Date.now();
  if (exif && exif.getTime() <= maintenant + 86_400_000 && exif.getFullYear() >= 2000) return { pris_le: exif.toISOString(), date_source: 'exif' };
  const recent = o.modifieLe !== undefined && Math.abs(maintenant - o.modifieLe) < 120_000;
  return { pris_le: new Date(maintenant).toISOString(), date_source: o.surPlace || recent ? 'prise' : 'import' };
}

