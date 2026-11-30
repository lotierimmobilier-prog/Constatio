export const LONGUEUR_MOT_DE_PASSE = 10;

export function emailValide(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());
}

export function motDePasseValide(v: string): boolean {
  return v.length >= LONGUEUR_MOT_DE_PASSE;
}

// Les formats contrôlés aussi par le serveur vivent avec les contrôles (un seul endroit).
export { siretValide, carteProValide, ecrireCartePro, telephoneValide } from '../../supabase/functions/_partage/controles';

export function codePostalValide(v: string): boolean {
  return /^\d{5}$/.test(v.trim());
}
