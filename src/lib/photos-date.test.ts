import { describe, expect, it } from 'vitest';
import { dateDePhoto, dateExif } from './photo-date';

/** Un JPEG minimal avec un bloc EXIF : IFD0 (DateTime, pointeur vers le sous-IFD) puis sous-IFD (DateTimeOriginal, décalage). */
function jpeg(o: { original?: string; modif?: string; decalage?: string; petitBoutiste?: boolean } = {}): Uint8Array {
  const le = o.petitBoutiste !== false;
  const tiff: number[] = [];
  const u16 = (n: number) => (le ? [n & 255, n >> 8] : [n >> 8, n & 255]);
  const u32 = (n: number) => (le ? [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24] : [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
  const ascii = (t: string) => [...t].map((c) => c.charCodeAt(0)).concat(0);
  const entrees0 = [o.modif ? 0x0132 : null, 0x8769].filter((x): x is number => x !== null);
  const sous = [o.original ? 0x9003 : null, o.decalage ? 0x9011 : null].filter((x): x is number => x !== null);
  const debutIfd0 = 8, finIfd0 = debutIfd0 + 2 + entrees0.length * 12 + 4;
  const debutSous = finIfd0, finSous = debutSous + 2 + sous.length * 12 + 4;
  let zone = finSous;
  const donnees: number[] = [];
  const placer = (t: string) => { const ou = zone; const b = ascii(t); donnees.push(...b); zone += b.length; return { ou, n: b.length }; };
  tiff.push(...(le ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8));
  tiff.push(...u16(entrees0.length));
  for (const tag of entrees0) {
    if (tag === 0x8769) tiff.push(...u16(tag), ...u16(4), ...u32(1), ...u32(debutSous));
    else { const p = placer(o.modif!); tiff.push(...u16(tag), ...u16(2), ...u32(p.n), ...u32(p.ou)); }
  }
  tiff.push(...u32(0), ...u16(sous.length));
  for (const tag of sous) { const p = placer(tag === 0x9003 ? o.original! : o.decalage!); tiff.push(...u16(tag), ...u16(2), ...u32(p.n), ...u32(p.ou)); }
  tiff.push(...u32(0), ...donnees);
  const app1 = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xe1, (app1.length + 2) >> 8, (app1.length + 2) & 255, ...app1, 0xff, 0xda, 0, 2, 0xff, 0xd9]);
}
const locale = (a: number, m: number, j: number, h: number, mi: number, s: number) => new Date(a, m - 1, j, h, mi, s).toISOString();

describe('date de prise de vue (EXIF)', () => {
  it('lit DateTimeOriginal, dans les deux ordres d’octets', () => {
    expect(dateExif(jpeg({ original: '2026:11:28 14:05:09' }))?.toISOString()).toBe(locale(2026, 11, 28, 14, 5, 9));
    expect(dateExif(jpeg({ original: '2026:11:28 14:05:09', petitBoutiste: false }))?.toISOString()).toBe(locale(2026, 11, 28, 14, 5, 9));
  });
  it('préfère la prise de vue à la date de modification, et tient compte du décalage horaire s’il est écrit', () => {
    expect(dateExif(jpeg({ original: '2026:11:28 14:05:09', modif: '2026:11:30 09:00:00' }))?.toISOString()).toBe(locale(2026, 11, 28, 14, 5, 9));
    expect(dateExif(jpeg({ original: '2026:11:28 14:05:09', decalage: '+01:00' }))?.toISOString()).toBe('2026-11-28T13:05:09.000Z');
    expect(dateExif(jpeg({ modif: '2026:11:30 09:00:00' }))?.toISOString()).toBe(locale(2026, 11, 30, 9, 0, 0));
  });
  it('rend null sans EXIF, pour un PNG, un fichier tronqué ou une date illisible, sans lever', () => {
    expect(dateExif(jpeg())).toBeNull();
    expect(dateExif(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5, 6, 7, 8]))).toBeNull();
    expect(dateExif(new Uint8Array(0))).toBeNull();
    expect(dateExif(jpeg({ original: '2026:11:28 14:05:09' }).slice(0, 30))).toBeNull();
    expect(dateExif(jpeg({ original: '0000:00:00 00:00:00' }))).toBeNull();
    expect(dateExif(jpeg({ original: 'pas une date du tout' }))).toBeNull();
  });
});

describe('date affichée pour une photo', () => {
  const T = Date.UTC(2026, 10, 30, 10, 0, 0);
  it('date du fichier quand elle existe : « Prise le », à la vraie date', () => {
    expect(dateDePhoto(new Date('2026-11-28T13:05:09Z'), { surPlace: false, maintenant: T })).toEqual({ pris_le: '2026-11-28T13:05:09.000Z', date_source: 'exif' });
  });
  it('photo de la galerie sans date : « Importée le », jamais « Prise le »', () => {
    expect(dateDePhoto(null, { surPlace: false, modifieLe: T - 5 * 86_400_000, maintenant: T })).toEqual({ pris_le: '2026-11-30T10:00:00.000Z', date_source: 'import' });
    expect(dateDePhoto(null, { surPlace: false, maintenant: T }).date_source).toBe('import');
  });
  it('prise à l’instant (rafale, ou fichier créé il y a quelques secondes) : « Prise le », maintenant', () => {
    expect(dateDePhoto(null, { surPlace: true, maintenant: T })).toEqual({ pris_le: '2026-11-30T10:00:00.000Z', date_source: 'prise' });
    expect(dateDePhoto(null, { surPlace: false, modifieLe: T - 20_000, maintenant: T }).date_source).toBe('prise');
  });
  it('une date de fichier dans le futur ou absurde n’est pas crue', () => {
    expect(dateDePhoto(new Date('2031-01-01T00:00:00Z'), { surPlace: false, maintenant: T }).date_source).toBe('import');
    expect(dateDePhoto(new Date('1980-01-01T00:00:00Z'), { surPlace: false, maintenant: T }).date_source).toBe('import');
  });
});
