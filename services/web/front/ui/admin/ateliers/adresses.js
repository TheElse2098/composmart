/* ============================================================================
   adresses.js — les adresses des pages d'administration des ateliers, telles
   que le contrôleur d'evenements-api les sert (admin-pages/controleur.php).
   ============================================================================ */

/** Racine de l'espace des ateliers. */
export const ADRESSE_ATELIERS = '/evenements-admin';

export const ADRESSES = Object.freeze({
  liste: ADRESSE_ATELIERS,
  anecdotes: ADRESSE_ATELIERS + '/anecdotes',
  images: ADRESSE_ATELIERS + '/images',
  /** La bibliothèque de parcours. */
  parcours: ADRESSE_ATELIERS + '/parcours',
  /** L'éditeur d'un parcours. @param {number | string} id */
  parcoursEdition: (id) => ADRESSE_ATELIERS + '/parcours/' + encodeURIComponent(String(id)),
  /** Le déroulé propre à un événement, dans le même éditeur. @param {number | string} id */
  deroule: (id) => ADRESSE_ATELIERS + '/' + encodeURIComponent(String(id)) + '/deroule',
  /** La console de suivi d'un événement. @param {number | string} id */
  suivi: (id) => ADRESSE_ATELIERS + '/' + encodeURIComponent(String(id)),
});
