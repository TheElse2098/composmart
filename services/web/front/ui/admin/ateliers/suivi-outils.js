/* ============================================================================
   suivi-outils.js — les calculs de la console de suivi d'un atelier, sans
   affichage : testables sous Node.
   ============================================================================ */

/** Intervalle du sondage de la console : compteurs, réponses et classement
 *  suivent l'atelier sans action de l'animateur. */
export const SONDAGE_MS = 3000;

/** Le libellé de statut, tel que la console l'affiche. */
export const STATUTS_SUIVI = { prevu: 'Prévu', ouvert: 'Ouvert aux inscriptions', en_cours: 'En cours', termine: 'Terminé', annule: 'Annulé' };

/** Types dont les réponses s'affichent en barres. */
const A_BARRES = ['quiz', 'sondage', 'vrai_faux'];
/** Types notés à la main par l'animateur. */
const NOTATION_MANUELLE = ['defi', 'question_ouverte'];

/**
 * L'événement suivi, d'après l'adresse (/evenements-admin/<id>), ou null.
 * @param {string} chemin
 * @returns {number | null}
 */
export function evenementDe(chemin) {
  const m = chemin.match(/\/(\d+)\/?$/);
  return m ? Number(m[1]) : null;
}

/**
 * L'adresse que les participants ouvrent (et que le QR code porte).
 * @param {string} origine  location.origin
 * @param {string} code
 */
export function lienRejoindre(origine, code) {
  return origine + '/evenement?code=' + encodeURIComponent(code);
}

/**
 * Une couleur d'équipe utilisable telle quelle dans un style, ou null.
 * @param {unknown} couleur
 * @returns {string | null}
 */
export function couleurSure(couleur) {
  return typeof couleur === 'string' && /^#[0-9a-f]{3,8}$/i.test(couleur) ? couleur : null;
}

/**
 * Le déroulé se retouche-t-il encore ? Seulement avant le démarrage. Le
 * serveur applique la règle complète (il regarde aussi les réponses reçues) ;
 * ici on décide seulement quoi montrer.
 * @param {{ statut: string, supprime: boolean }} evt
 */
export function derouleOuvert(evt) {
  return ['prevu', 'ouvert'].includes(evt.statut) && !evt.supprime;
}

/**
 * La zone des réponses est-elle utile pour cette slide ? Les types notés à la
 * main s'affichent même sans réponse (un défi ne se répond pas depuis le
 * téléphone), les barres dès la question posée, à zéro.
 * @param {{ type: string } | null} slide
 * @param {number} nbReponses
 */
export function montrerResultats(slide, nbReponses) {
  if (!slide) return false;
  return nbReponses > 0 || NOTATION_MANUELLE.includes(slide.type) || A_BARRES.includes(slide.type);
}

/**
 * La carte affiche-t-elle un classement vivant (à suivre à chaque sondage) ?
 * @param {{ type: string, contenu?: any } | null} slide
 */
export function slideAvecClassement(slide) {
  if (!slide) return false;
  return slide.type === 'classement' || (slide.type === 'fin' && !!(slide.contenu || {}).afficher_classement);
}

/**
 * @typedef {object} Resultats  Réponse de animation.php?action=resultats.
 * @property {string} type
 * @property {any} contenu
 * @property {number} points
 * @property {{ participant_id: number, nom: string, equipe_id: number | null, reponse: any, points: number, correct: boolean | null }[]} reponses
 * @property {Record<string, number>} repartition
 *
 * @typedef {{ libelle: string, nb: number, pct: number, juste: boolean, tete: boolean }} Barre
 */

/**
 * Les barres d'un quiz, d'un vrai/faux ou d'un sondage. Le pourcentage est
 * celui des RÉPONDANTS, pas des voix : à plusieurs bonnes réponses, une
 * personne coche plusieurs cases, et la somme dépasse alors 100 % — c'est le
 * chiffre utile (« 80 % ont coché les épluchures »).
 * @param {Resultats} d
 * @returns {{ repondants: number, multi: boolean, barres: Barre[] } | null}
 */
export function barresResultats(d) {
  if (!A_BARRES.includes(d.type)) return null;
  const contenu = d.contenu || {};
  const options = d.type === 'vrai_faux' ? ['Faux', 'Vrai'] : (contenu.options || []);
  // Les clés de répartition sont normalisées en '0', '1'… côté serveur.
  const nbs = options.map((/** @type {unknown} */ _o, /** @type {number} */ i) => (d.repartition || {})[String(i)] || 0);
  const repondants = (d.reponses || []).length;
  const multi = Array.isArray(contenu.correct);
  const max = Math.max(0, ...nbs);
  const barres = options.map((/** @type {unknown} */ o, /** @type {number} */ i) => {
    const nb = nbs[i];
    const juste = d.type === 'vrai_faux' ? Boolean(contenu.correct) === (i === 1)
      : multi ? contenu.correct.includes(i)
      : contenu.correct === i;
    return {
      libelle: String(o),
      nb,
      pct: repondants ? Math.round(nb / repondants * 100) : 0,
      // Un sondage n'a pas de bonne réponse : on distingue l'option en tête.
      juste: d.type !== 'sondage' && juste,
      tete: d.type === 'sondage' && nb > 0 && nb === max,
    };
  });
  return { repondants, multi, barres };
}

/**
 * Heure d'arrivée d'un participant, « 14:05 ».
 * @param {string} sql
 */
export function heureArrivee(sql) {
  return new Date(String(sql).replace(' ', 'T')).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

/** Ce qu'on peut faire d'un événement depuis sa console, selon son statut
 *  (en plus d'Annuler et Supprimer, sauf s'il est annulé ou supprimé). */
export const ACTIONS_SUIVI = {
  prevu: [{ action: 'ouvrir', classe: 'btn-p', libelle: '▶ Ouvrir les inscriptions' }],
  ouvert: [{ action: 'reprevoir', classe: 'btn-s', libelle: '↩ Repasser en Prévu' }, { action: 'demarrer', classe: 'btn-p', libelle: '🟢 Démarrer' }],
  en_cours: [{ action: 'terminer', classe: 'btn-s', libelle: '🏁 Terminer' }],
  termine: [],
};

/** La question posée avant chaque changement d'état : ouvrir trop tôt ou
 *  terminer par mégarde a un effet immédiat sur les téléphones de la salle. */
export const CONFIRMATIONS_SUIVI = {
  ouvrir: { titre: 'Ouvrir les inscriptions ?', texte: 'Les participants pourront rejoindre avec le code.', valider: 'Ouvrir' },
  reprevoir: { titre: 'Repasser en « Prévu » ?', texte: 'Les inscriptions seront coupées. Les personnes déjà inscrites restent en place.', valider: 'Repasser en Prévu' },
  demarrer: { titre: "Démarrer l'atelier ?", texte: 'Les inscriptions se ferment : personne ne pourra plus rejoindre.', valider: 'Démarrer' },
  terminer: { titre: "Terminer l'atelier ?", texte: 'Tous les participants seront déconnectés et renvoyés à l’écran de code.', valider: 'Terminer', danger: true },
  annuler: { titre: 'Annuler cet événement ?', texte: 'Tous les participants seront déconnectés. Personne ne pourra plus rejoindre.', valider: 'Annuler l’événement', danger: true },
  supprimer: { titre: 'Supprimer cet événement ?', texte: 'Il disparaît de la liste mais reste consultable dans les supprimés. Aucune donnée n’est effacée.', valider: 'Supprimer', danger: true },
  restaurer: { titre: 'Restaurer cet événement ?', texte: 'Il réapparaîtra dans la liste, avec son statut d’origine.', valider: 'Restaurer' },
};

/**
 * Les boutons de l'en-tête, dans l'ordre.
 * @param {{ statut: string, supprime: boolean }} evt
 * @returns {{ action: string, classe: string, libelle: string }[]}
 */
export function actionsDe(evt) {
  if (evt.supprime) return [{ action: 'restaurer', classe: 'btn-vert', libelle: '↩ Restaurer' }];
  if (evt.statut === 'annule') return [];
  return [
    ...(ACTIONS_SUIVI[/** @type {keyof typeof ACTIONS_SUIVI} */ (evt.statut)] || []),
    { action: 'annuler', classe: 'btn-orange', libelle: '✕ Annuler' },
    { action: 'supprimer', classe: 'btn-rouge', libelle: '🗑 Supprimer' },
  ];
}

/**
 * Un parcours de la bibliothèque, tel qu'on le propose dans une liste.
 * @param {{ nom: string, nb_slides: number }} p
 */
export const libelleParcours = (p) => p.nom + ' — ' + p.nb_slides + ' slides';

/** Indication sous le choix du mode de progression : il décide aussi de qui
 *  peut encore entrer une fois l'atelier démarré, ce qui ne se devine pas. */
export const AIDES_MODE = {
  individuel: "Chacun avance à son rythme depuis la première slide. Les retardataires peuvent rejoindre même une fois l'atelier démarré — c'est ce qui permet un événement qui dure la journée.",
  commun: "L'écran de tous suit le bouton Suivant de l'animateur. Une fois l'atelier démarré, plus personne ne peut rejoindre : un retardataire tomberait au milieu d'une question.",
};

/** Indication sous le choix du mode d'équipes. */
export const AIDES_EQUIPES = {
  aucun: 'Aucun classement par équipe : chacun joue pour lui.',
  manuel: "Tu crées les équipes et tu y places les participants depuis l'onglet Participants.",
  auto: "Chaque arrivant est placé dans l'équipe la moins fournie, pour garder des effectifs équilibrés.",
  libre: 'Tu crées les équipes, les participants choisissent la leur dans ta liste.',
  autonome: 'Les participants créent leurs propres équipes et se retrouvent en cherchant par nom. Ils peuvent en changer à tout moment.',
};

/**
 * Les tags d'images choisis pour un événement (« nature, hiver »).
 * @param {string | null | undefined} texte
 * @returns {string[]}
 */
export function tagsDe(texte) {
  return String(texte || '').split(',').map((t) => t.trim()).filter(Boolean);
}

/**
 * Attend qu'un onglet soit monté (sa feuille de style arrivée) : le premier
 * tour de sondage peut le précéder. Pas plus de 10 s : un onglet qui ne se
 * monte pas ne doit pas figer la console entière — la suite échoue alors, et
 * la page le signale.
 * @param {{ apresMontage: (action: () => void) => void }} composant
 * @returns {Promise<void>}
 */
export function attendreMontage(composant) {
  return new Promise((pret) => {
    const delai = setTimeout(() => pret(), 10000);
    composant.apresMontage(() => { clearTimeout(delai); pret(); });
  });
}
