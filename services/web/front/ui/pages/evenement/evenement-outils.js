/* ============================================================================
   evenement-outils.js — les règles de l'écran participant, sans affichage :
   testables sous Node.
   ============================================================================ */
import { ErreurApi, texteErreur } from '../../socle/api.js';
import { dateSql } from '../../socle/outils.js';

/** L'écran suit l'animateur : le serveur est interrogé à ce rythme. */
export const SONDAGE_MS = 2500;

/** Un tour de sondage sans réponse depuis ce délai n'empêche plus le suivant
 *  de partir (réseau mobile qui bascule, tunnel). */
export const TOUR_BLOQUE_MS = 8000;

/** Échecs de suite tolérés avant de rendre la main : un atelier ne s'arrête
 *  pas sur un hoquet réseau, mais personne ne reste devant un écran mort. */
export const ECHECS_MAX = 4;

/** Temps de lecture minimal d'une slide en parcours individuel, en secondes. */
export const LECTURE_MINI = 4;

export const CONNEXION_PERDUE = "Connexion perdue avec l'atelier.";

/**
 * Réponse de live.php?action=etat.
 * @typedef {object} EtatParticipant
 * @property {{ nom: string, points: number }} participant
 * @property {{ titre: string, statut: string, mode: string, theme?: string }} evenement
 * @property {string} mode_equipes
 * @property {{ id: number, nom: string, couleur: string }} [equipe]
 * @property {string} ecran           attente, slide
 * @property {SlidePublique} [slide]
 * @property {boolean} [repond]       la slide attend une réponse
 * @property {{ reponse: any, points: number, correct: boolean | null } | null} [ma_reponse]
 * @property {number} [index]         parcours individuel seulement
 * @property {number} [total]
 * @property {boolean} [sortir]       atelier terminé ou annulé
 * @property {string} [motif]
 *
 * @typedef {{ id: number, type: string, titre: string | null, points: number, contenu: any }} SlidePublique
 */

/** Le participant peut-il choisir (et changer) son équipe ? @param {string} mode */
export const equipeAuChoix = (mode) => mode === 'libre' || mode === 'autonome';

/**
 * Le choix d'équipe passe avant le parcours tant que le participant n'en a
 * pas, ou s'il a demandé à en changer.
 * @param {EtatParticipant} d
 * @param {boolean} demande
 */
export function doitChoisirEquipe(d, demande) {
  return equipeAuChoix(d.mode_equipes) && (!d.equipe || demande);
}

/**
 * Ce qui, en changeant, oblige à redessiner l'écran. Rien d'autre n'y entre :
 * redessiner à chaque sondage effacerait la réponse en cours de saisie.
 * @param {EtatParticipant} d
 * @param {boolean} choixEquipe
 */
export function signatureEcran(d, choixEquipe) {
  return [choixEquipe ? 'equipes' : d.ecran, d.slide ? d.slide.id : 0, d.ma_reponse ? 'R' : '-', d.equipe ? d.equipe.id : 0].join('|');
}

/**
 * Pourquoi un sondage a échoué, et ce qu'il faut en faire :
 *   perdue      le serveur ne connaît plus ce jeton
 *   definitive  l'atelier n'existe plus : inutile de garder le jeton
 *   serveur     le serveur a répondu par une erreur expliquée
 * Sinon, simple coupure : le jeton reste bon.
 * @param {unknown} erreur
 */
export function lireEchec(erreur) {
  const corps = erreur instanceof ErreurApi && erreur.donnees && typeof erreur.donnees === 'object' ? /** @type {any} */ (erreur.donnees) : {};
  const serveur = typeof corps.error === 'string' && corps.error !== '';
  return {
    perdue: corps.error === 'session_perdue',
    definitive: corps.error === 'Événement indisponible.',
    serveur,
    motif: serveur ? texteErreur(erreur, CONNEXION_PERDUE) : CONNEXION_PERDUE,
  };
}

/**
 * « Salle 3 · 12 mars à 14:00 ».
 * @param {{ lieu?: string | null, date?: string | null }} evt
 */
export function resumeEvenement(evt) {
  const date = evt.date
    ? dateSql(evt.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
    : '';
  return [evt.lieu, date].filter(Boolean).join(' · ');
}

/**
 * Les équipes dont le nom contient la recherche.
 * @template {{ nom: string }} T
 * @param {T[]} equipes
 * @param {string} recherche
 * @returns {T[]}
 */
export function filtrerEquipes(equipes, recherche) {
  const q = recherche.trim().toLowerCase();
  return q ? equipes.filter((e) => e.nom.toLowerCase().includes(q)) : equipes;
}
