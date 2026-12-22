/* ============================================================================
   L'écran des participants d'un atelier (/evenement) : code, pseudo, jeton,
   sondage, réponses, parcours individuel, équipes.
   ============================================================================ */
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { FauxEvenement, fauxFetch, installerFauxDom } from './faux-dom.mjs';

const dom = installerFauxDom();
const PAGE = '../../services/web/front/ui/pages/evenement/';
const outils = await import(PAGE + 'evenement-outils.js');
const { ErreurApi } = await import('../../services/web/front/ui/socle/api.js');
await import(PAGE + 'evenement.js');

const g = /** @type {any} */ (globalThis);
/** Un navigateur récent : il connaît 100dvh. */
g.CSS = { supports: () => true };

const QUIZ = { id: 71, type: 'quiz', titre: '', points: 10, contenu: { question: 'Au compost ?', options: ['Viande', 'Épluchures', 'Verre'] } };
const QUIZ_CORRIGE = { ...QUIZ, contenu: { ...QUIZ.contenu, correct: 1 } };
const TEXTE = { id: 70, type: 'texte', titre: 'Intro', points: 0, contenu: { corps: 'Bonjour' } };

/** @param {object} [surcharge] */
const etat = (surcharge = {}) => ({
  participant: { nom: 'Léa', points: 5 },
  evenement: { titre: 'Atelier', statut: 'en_cours', mode: 'commun', theme: 'papier' },
  mode_equipes: 'aucun', ecran: 'slide', slide: QUIZ, repond: true, ma_reponse: null, ...surcharge,
});
const individuel = (/** @type {object} */ surcharge = {}) => etat({
  evenement: { titre: 'Atelier', statut: 'en_cours', mode: 'individuel', theme: 'foret' }, index: 0, total: 3, ...surcharge,
});

/**
 * Un serveur d'atelier dont on change l'état entre deux tours.
 * @param {{ etat?: object, panne?: boolean, perdu?: boolean, erreur?: string, equipes?: object, classement?: object, post?: (adresse: string, options: any) => any, code?: object }} s
 */
function serveur(s) {
  return fauxFetch((adresse, options) => {
    if (s.panne) return new Error('réseau');
    if (options.method === 'POST') return (s.post && s.post(adresse, options)) || { corps: { ok: true } };
    if (adresse.includes('verifier_code')) return { corps: s.code ?? { ok: true, ouvert: true, titre: 'Atelier <b>A</b>', lieu: 'Salle 3', date: '2026-03-12 14:00:00' } };
    if (s.perdu) return { statut: 403, corps: { error: 'session_perdue' } };
    if (s.erreur) return { corps: { error: s.erreur } };
    if (adresse.includes('action=equipes')) return { corps: s.equipes };
    if (adresse.includes('action=classement')) return { corps: s.classement ?? { joueurs: [], equipes: [] } };
    return { corps: structuredClone(s.etat ?? etat()) };
  });
}

async function stabiliser() {
  for (let i = 0; i < 4; i++) await dom.stabiliser();
}
async function tour() {
  mock.timers.tick(outils.SONDAGE_MS);
  await stabiliser();
}
/** @param {() => Promise<void>} action */
async function enSilence(action) {
  const origine = console.error;
  console.error = () => {};
  try { await action(); } finally { console.error = origine; }
}

const corpsDe = (/** @type {any} */ a) => Object.fromEntries(new URLSearchParams(String(a.options.body)));
const envois = (/** @type {any} */ reseau) => reseau.appels.filter((/** @type {any} */ a) => a.options.method === 'POST');
const jeton = () => g.localStorage.getItem('evt_token');
const soumettre = (/** @type {any} */ f) => f.dispatchEvent(new FauxEvenement('submit'));
const message = (/** @type {any} */ page) => (page.querySelector('.evt-msg').hidden ? null : page.querySelector('.evt-msg').textContent);
const boite = () => dom.document.querySelectorAll('cs-dialogue').at(-1);

/** Monte la page ; avec un jeton déjà en mémoire, si on en donne un. */
async function monter(/** @type {{ jeton?: string, adresse?: string }} */ { jeton: j, adresse = '/evenement' } = {}) {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setInterval'] });
  dom.aller(adresse);
  if (j) g.localStorage.setItem('evt_token', j);
  const page = dom.monter('<cs-evenement><p>secours</p></cs-evenement>');
  await stabiliser();
  return page;
}

afterEach(async () => {
  mock.timers.reset();
  dom.vider();
  await dom.stabiliser();
});

// ── Règles ──────────────────────────────────────────────────────────────────

test('règles : signature de l’écran, choix d’équipe, lecture d’un échec', () => {
  assert.equal(outils.signatureEcran(etat(), false), outils.signatureEcran(etat({ participant: { nom: 'Léa', points: 99 } }), false), 'des points en plus ne redessinent pas');
  assert.notEqual(outils.signatureEcran(etat(), false), outils.signatureEcran(etat({ ma_reponse: { reponse: 1 } }), false));
  assert.equal(outils.doitChoisirEquipe(etat({ mode_equipes: 'manuel' }), true), false);
  assert.equal(outils.doitChoisirEquipe(etat({ mode_equipes: 'libre' }), false), true);
  assert.equal(outils.doitChoisirEquipe(etat({ mode_equipes: 'autonome', equipe: { id: 1 } }), false), false);
  assert.equal(outils.doitChoisirEquipe(etat({ mode_equipes: 'autonome', equipe: { id: 1 } }), true), true);
  const refus = (/** @type {string} */ error) => outils.lireEchec(new ErreurApi(error, { statut: 403, donnees: { error } }));
  assert.equal(refus('session_perdue').perdue, true);
  assert.equal(refus('Événement indisponible.').definitive, true);
  assert.deepEqual(outils.lireEchec(new ErreurApi('Connexion au serveur impossible.')), { perdue: false, definitive: false, serveur: false, motif: outils.CONNEXION_PERDUE });
  assert.equal(outils.resumeEvenement({ lieu: null, date: null }), '');
  assert.deepEqual(outils.filtrerEquipes([{ nom: 'Les Vers' }, { nom: 'Bio' }], ' vers ').map((e) => e.nom), ['Les Vers']);
});

// ── Rejoindre ───────────────────────────────────────────────────────────────

test('rejoindre : code du QR prérempli, pseudo, jeton gardé, adresse nettoyée, atelier affiché', async () => {
  const reseau = serveur({ post: (a) => (a.includes('rejoindre') ? { corps: { ok: true, token: 'JETON' } } : null) });
  const page = await monter({ adresse: '/evenement?code=abc123' });
  assert.equal(page.querySelector('[name="code"]').value, 'ABC123');
  assert.equal(reseau.appels.length, 0, 'rien ne part sans le participant');

  soumettre(page.querySelector('.evt-code'));
  await stabiliser();
  assert.equal(reseau.appels[0].adresse, '/api/evenements/rejoindre.php?action=verifier_code&code=ABC123');
  assert.equal(page.querySelector('.evt-inscription').hidden, false);
  assert.equal(page.querySelector('.evt-fiche .evt-titre').textContent, 'Atelier <b>A</b>');
  assert.match(page.querySelector('.evt-resume').textContent, /^Salle 3 · 12 mars/);

  page.querySelector('[name="nom"]').value = ' Léa ';
  soumettre(page.querySelector('.evt-nom'));
  soumettre(page.querySelector('.evt-nom'));
  await stabiliser();
  assert.equal(envois(reseau).length, 1, 'un double appui n’inscrit pas deux fois');
  assert.equal(envois(reseau)[0].adresse, '/api/evenements/rejoindre.php?action=rejoindre');
  assert.deepEqual(corpsDe(envois(reseau)[0]), { code: 'ABC123', nom_affiche: 'Léa' });
  assert.equal(jeton(), 'JETON');
  assert.equal(g.location.pathname, '/evenement');
  assert.equal(page.querySelector('.evt-atelier').hidden, false);
  assert.ok(page.classList.contains('en-atelier') && page.classList.contains('sl-scene'));
  assert.ok(dom.document.body.classList.contains('evenement-en-cours'));
  assert.equal(page.getAttribute('data-theme-slide'), 'papier');
  assert.equal(page.querySelector('.evt-qui').textContent, '👤 Léa · 5 pts');
});

test('rejoindre : un refus s’affiche et rien n’est gardé', async () => {
  serveur({ code: { error: "L'atelier a déjà commencé : les inscriptions sont closes." } });
  const page = await monter();
  page.querySelector('[name="code"]').value = 'XYZ';
  await enSilence(async () => { soumettre(page.querySelector('.evt-code')); await stabiliser(); });
  assert.equal(message(page), "L'atelier a déjà commencé : les inscriptions sont closes.");
  assert.equal(page.querySelector('.evt-code').hidden, false);
  assert.equal(page.querySelector('.evt-code [type="submit"]').disabled, false);
  assert.equal(jeton(), null);
});

test('rejoindre : stockage refusé par le navigateur, l’atelier marche quand même', async () => {
  serveur({ post: (a) => (a.includes('rejoindre') ? { corps: { ok: true, token: 'J' } } : null) });
  const page = await monter();
  const origine = g.localStorage.setItem;
  g.localStorage.setItem = () => { throw new Error('refusé'); };
  try {
    soumettre(page.querySelector('.evt-code'));
    await stabiliser();
    soumettre(page.querySelector('.evt-nom'));
    await stabiliser();
  } finally {
    g.localStorage.setItem = origine;
  }
  assert.equal(page.querySelector('.evt-atelier').hidden, false);
});

test('hauteur : un navigateur sans dvh reçoit la hauteur visible', async () => {
  serveur({});
  g.CSS = { supports: () => false };
  g.innerHeight = 640;
  /** @type {string[]} */
  const poses = [];
  dom.document.body.style.setProperty = (/** @type {string} */ nom, /** @type {string} */ valeur) => poses.push(nom + '=' + valeur);
  try {
    await monter();
    assert.ok(dom.document.body.classList.contains('evenement-h-js'));
    g.innerHeight = 500;
    g.dispatchEvent(new FauxEvenement('resize'));
    assert.deepEqual(poses, ['--h-ecran=640px', '--h-ecran=500px']);
  } finally {
    g.CSS = { supports: () => true };
  }
});

// ── Le jeton ────────────────────────────────────────────────────────────────

test('jeton : page rechargée, l’atelier reprend sans redemander le code', async () => {
  const reseau = serveur({});
  const page = await monter({ jeton: 'J1' });
  assert.equal(reseau.appels[0].adresse, '/api/evenements/live.php?action=etat&token=J1');
  assert.equal(page.querySelector('.evt-atelier').hidden, false);
  assert.equal(message(page), null);
  assert.equal(jeton(), 'J1');
});

test('jeton : inconnu du serveur ou atelier terminé, il est oublié et le code redemandé', async () => {
  serveur({ perdu: true });
  let page = await monter({ jeton: 'J1' });
  assert.equal(message(page), 'Ta session a expiré, entre à nouveau le code.');
  assert.equal(page.querySelector('.evt-code').hidden, false);
  assert.equal(jeton(), null);
  dom.vider();

  const s = { etat: etat() };
  const reseau = serveur(s);
  page = await monter({ jeton: 'J2' });
  s.etat = etat({ ecran: 'termine', sortir: true, motif: "L'atelier est terminé. Merci de votre participation !" });
  await tour();
  assert.equal(message(page), "L'atelier est terminé. Merci de votre participation !");
  assert.equal(jeton(), null);
  assert.equal(page.classList.contains('en-atelier'), false);
  assert.equal(dom.document.body.classList.contains('evenement-en-cours'), false);
  assert.equal(page.querySelector('.sl'), null);
  const n = reseau.appels.length;
  await tour();
  assert.equal(reseau.appels.length, n, 'le sondage est arrêté');
});

test('jeton : une coupure réseau ne le perd pas (l’ancienne page l’effaçait)', async () => {
  const s = { panne: true };
  serveur(s);
  await enSilence(async () => {
    let page = await monter({ jeton: 'J1' });
    assert.equal(message(page), 'Reprise de ta session…', 'on réessaie');
    for (let i = 1; i < outils.ECHECS_MAX; i++) await tour();
    assert.match(message(page), /Connexion perdue.*Recharge la page/);
    assert.equal(jeton(), 'J1');
    dom.vider();
    s.panne = false;
    page = await monter({ jeton: 'J1' });
    assert.equal(page.querySelector('.evt-atelier').hidden, false, 'la place est retrouvée');
  });
});

test('coupure en plein atelier : l’écran reste, et l’atelier reprend tout seul', async () => {
  const s = { panne: false };
  serveur(s);
  const page = await monter({ jeton: 'J1' });
  const carte = page.querySelector('.sl');
  await enSilence(async () => {
    s.panne = true;
    for (let i = 1; i < outils.ECHECS_MAX; i++) await tour();
    assert.equal(page.querySelector('.sl'), carte);
    s.panne = false;
    await tour();
    s.panne = true;
    for (let i = 1; i < outils.ECHECS_MAX; i++) await tour();
    assert.equal(page.querySelector('.sl'), carte, 'le compte des échecs est reparti de zéro');
  });
});

test('atelier supprimé : le motif s’affiche et le jeton est oublié', async () => {
  serveur({ erreur: 'Événement indisponible.' });
  await enSilence(async () => {
    const page = await monter({ jeton: 'J1' });
    assert.equal(message(page), 'Événement indisponible.');
    assert.equal(jeton(), null);
  });
});

test('quitter : confirmé, le jeton est oublié', async () => {
  serveur({});
  const page = await monter({ jeton: 'J1' });
  page.querySelector('[data-action="quitter"]').click();
  await stabiliser();
  boite().querySelector('[data-reponse="non"]').click();
  await stabiliser();
  assert.equal(jeton(), 'J1');
  page.querySelector('[data-action="quitter"]').click();
  await stabiliser();
  boite().querySelector('[data-reponse="oui"]').click();
  await stabiliser();
  assert.equal(jeton(), null);
  assert.equal(message(page), "Tu as quitté l'atelier.");
});

// ── Répondre ────────────────────────────────────────────────────────────────

test('réponse : un seul envoi, correction affichée, un sondage parti avant ne la recouvre pas', async () => {
  const s = {
    etat: etat(),
    post: () => ({ corps: { ok: true, slide: QUIZ_CORRIGE, ma_reponse: { reponse: 1, points: 10, correct: true }, points_total: 15 } }),
  };
  const reseau = serveur(s);
  const page = await monter({ jeton: 'J1' });
  const carte = page.querySelector('.sl');
  await tour();
  assert.equal(page.querySelector('.sl'), carte, 'rien ne change, rien n’est redessiné');

  // Un sondage part, puis le participant répond avant qu'il ne revienne.
  mock.timers.tick(outils.SONDAGE_MS);
  page.querySelectorAll('.sl__rep')[1].click();
  page.querySelectorAll('.sl__rep')[0].click();
  assert.ok(page.querySelectorAll('.sl__rep').every((/** @type {any} */ b) => b.disabled));
  await stabiliser();
  assert.equal(envois(reseau).length, 1);
  assert.equal(envois(reseau)[0].adresse, '/api/evenements/live.php?action=repondre');
  assert.deepEqual(corpsDe(envois(reseau)[0]), { token: 'J1', slide_id: '71', reponse: '1' });
  assert.ok(page.querySelector('.sl__rep--juste'));
  assert.match(page.querySelector('.evt-qui').textContent, /15 pts/);
});

test('réponse refusée : message, et la question revient', async () => {
  const s = { etat: etat(), post: () => ({ corps: { error: "Cette question n'est plus à l'écran." } }) };
  serveur(s);
  const page = await monter({ jeton: 'J1' });
  await enSilence(async () => { page.querySelectorAll('.sl__rep')[0].click(); await stabiliser(); });
  assert.equal(message(page), "Cette question n'est plus à l'écran.");
  assert.equal(page.querySelectorAll('.sl__rep')[0].disabled, false);
});

test('réponse : quiz à plusieurs bonnes réponses, estimation, question ouverte', async () => {
  const s = { etat: etat({ slide: { ...QUIZ, contenu: { ...QUIZ.contenu, multiple: true } } }), post: () => ({ statut: 500, texte: 'x' }) };
  const reseau = serveur(s);
  const page = await monter({ jeton: 'J1' });
  await enSilence(async () => {
    page.querySelector('#slValider').click();
    assert.equal(envois(reseau).length, 0, 'rien de coché : rien ne part');
    page.querySelectorAll('.sl__rep')[0].click();
    page.querySelectorAll('.sl__rep')[1].click();
    page.querySelectorAll('.sl__rep')[2].click();
    page.querySelectorAll('.sl__rep')[1].click();
    page.querySelector('#slValider').click();
    page.querySelector('#slValider').click();
    await stabiliser();
    assert.deepEqual(envois(reseau).map(corpsDe).map((/** @type {any} */ c) => c.reponse), ['[0,2]']);

    s.etat = etat({ slide: { id: 80, type: 'estimation', titre: '', points: 10, contenu: { question: 'Combien ?', unite: 'kg' } } });
    await tour();
    page.querySelector('#slValider').click();
    page.querySelector('#slEstim').value = '12.5';
    // La saisie survit au sondage.
    await tour();
    assert.equal(page.querySelector('#slEstim').value, '12.5');
    page.querySelector('#slValider').click();
    await stabiliser();
    assert.equal(corpsDe(envois(reseau).at(-1)).reponse, '12.5');

    s.etat = etat({ slide: { id: 81, type: 'question_ouverte', titre: '', points: 10, contenu: { question: 'Une idée ?' } } });
    await tour();
    page.querySelector('#slOuverte').value = '  Un "bac" ';
    page.querySelector('#slValider').click();
    await stabiliser();
    assert.equal(corpsDe(envois(reseau).at(-1)).reponse, JSON.stringify('Un "bac"'));
    assert.equal(envois(reseau).length, 3);
  });
});

test('réponse : extraits de jeu — choix, jours, mot à recomposer', async () => {
  const jeu = (/** @type {number} */ id, /** @type {object} */ contenu) => etat({ slide: { id, type: 'jeu', titre: '', points: 10, contenu } });
  const s = { etat: jeu(90, { jeu: 'temps-decompo', items: [{ nom: 'Trognon', emoji: '🍎' }, { nom: 'Verre', emoji: '🍾' }] }), post: () => ({ statut: 500, texte: 'x' }) };
  const reseau = serveur(s);
  const page = await monter({ jeton: 'J1' });
  await enSilence(async () => {
    page.querySelectorAll('[data-jeu]')[0].value = '60';
    page.querySelector('#slValider').click();
    await stabiliser();
    assert.equal(corpsDe(envois(reseau).at(-1)).reponse, '[60,0]');

    s.etat = jeu(91, { jeu: 'mot-mystere', items: [{ nom: 'Il aère la terre', emoji: '🪱', lettres: ['R', 'V', 'E'] }] });
    await tour();
    const tuile = (/** @type {string} */ l) => page.querySelectorAll('.sl__mm-tile').find((/** @type {any} */ t) => t.textContent === l);
    if (!tuile('V')) return assert.fail('les tuiles du mot-mystère ne sont pas dessinées');
    tuile('E').click();
    tuile('V').click();
    assert.equal(page.querySelector('[data-jeu]').value, 'EV');
    page.querySelectorAll('.sl__mm-slot')[0].click(); // on reprend le E
    assert.equal(tuile('E').disabled, false);
    tuile('E').click();
    tuile('R').click();
    assert.equal(page.querySelector('[data-jeu]').value, 'VER');
    assert.equal(page.querySelectorAll('.sl__mm-slot')[2].textContent, 'R');
    page.querySelector('#slValider').click();
    await stabiliser();
    assert.equal(corpsDe(envois(reseau).at(-1)).reponse, '["VER"]');
  });
});

test('classement : demandé avant de dessiner la carte', async () => {
  serveur({ etat: etat({ slide: { id: 95, type: 'classement', titre: '', points: 0, contenu: { portee: 'individuel' } }, repond: false }), classement: { joueurs: [{ nom: 'Max', points: 20, rang: 1 }], equipes: [], nb_joueurs: 1 } });
  const page = await monter({ jeton: 'J1' });
  assert.match(page.querySelector('.sl').textContent, /Max/);
});

test('avant le démarrage : salle d’attente, puis la première slide', async () => {
  const s = { etat: etat({ ecran: 'attente', slide: undefined }) };
  serveur(s);
  const page = await monter({ jeton: 'J1' });
  assert.equal(page.querySelector('.evt-attente').hidden, false);
  assert.match(page.querySelector('.evt-attente').textContent, /Bienvenue Léa/);
  s.etat = etat();
  await tour();
  assert.equal(page.querySelector('.evt-attente').hidden, true);
  assert.ok(page.querySelector('.sl'));
});

// ── Parcours individuel ─────────────────────────────────────────────────────

test('individuel : « Suivant » après lecture, après réponse ; fin de parcours', async () => {
  const s = { etat: individuel({ slide: TEXTE, repond: false }), post: (/** @type {string} */ a) => (a.includes('suivant') ? { corps: { ok: true, index: 1 } } : null) };
  const reseau = serveur(s);
  const page = await monter({ jeton: 'J1' });
  const suivant = () => page.querySelector('[data-suivant]');
  assert.deepEqual([suivant().disabled, suivant().textContent], [true, 'Suivant → 4']);
  mock.timers.tick(1000);
  assert.equal(suivant().textContent, 'Suivant → 3');
  mock.timers.tick(3000);
  await stabiliser();
  assert.deepEqual([suivant().disabled, suivant().textContent], [false, 'Suivant →']);

  s.etat = individuel({ index: 1 });
  suivant().click();
  suivant().click();
  await stabiliser();
  assert.equal(envois(reseau).length, 1);
  assert.equal(suivant().textContent, 'Réponds pour continuer');

  s.etat = individuel({ index: 2, slide: { ...TEXTE, id: 99 }, repond: false });
  await tour();
  assert.equal(suivant().textContent, '🏁 Parcours terminé');
  assert.equal(page.querySelectorAll('[data-suivant]').length, 1);
});

test('individuel : une vidéo s’écoute jusqu’au bout, une vidéo illisible ne bloque personne', async () => {
  const video = (/** @type {number} */ id) => individuel({ slide: { id, type: 'media', titre: '', points: 0, contenu: { media_type: 'video', url: '/x.mp4' } }, repond: false });
  const s = { etat: video(60) };
  serveur(s);
  const page = await monter({ jeton: 'J1' });
  const suivant = () => page.querySelector('[data-suivant]');
  assert.equal(suivant().textContent, "Écoute jusqu'au bout");
  page.querySelector('video').dispatchEvent(new FauxEvenement('ended', { bubbles: false }));
  assert.equal(suivant().disabled, false);
  s.etat = video(61);
  await tour();
  assert.equal(suivant().disabled, true);
  page.querySelector('video').dispatchEvent(new FauxEvenement('error', { bubbles: false }));
  assert.equal(suivant().disabled, false);
});

// ── Équipes ─────────────────────────────────────────────────────────────────

const EQUIPE = (/** @type {number} */ id, /** @type {string} */ nom, /** @type {object} */ plus = {}) => ({ id, nom, couleur: '#c04f2e', membres: 1, complete: false, mienne: false, ...plus });

test('équipes autonomes : l’accueil suit la salle, création, erreur du serveur', async () => {
  const s = {
    etat: etat({ mode_equipes: 'autonome' }),
    equipes: { equipes: /** @type {object[]} */ ([]), mode: 'autonome', peut_creer: true, equipes_max: 0 },
    post: (/** @type {string} */ a) => (a.includes('creer_equipe') ? { corps: { error: 'Une équipe porte déjà ce nom. Rejoins-la, ou trouves-en un autre.' } } : null),
  };
  const reseau = serveur(s);
  const page = await monter({ jeton: 'J1' });
  const eq = page.querySelector('cs-equipe-atelier');
  assert.equal(eq.hidden, false);
  assert.equal(page.querySelector('.sl'), null, 'l’équipe d’abord');
  assert.equal(eq.querySelector('[data-vue="liste"]').disabled, true);

  s.equipes = { ...s.equipes, equipes: [EQUIPE(5, 'Les vers')] };
  await tour();
  assert.equal(eq.querySelector('[data-vue="liste"]').disabled, false, 'la première équipe créée débloque les autres');

  eq.querySelector('[data-vue="creer"]').click();
  eq.querySelector('[name="nom"]').value = 'Les vers';
  await tour();
  assert.equal(eq.querySelector('[name="nom"]').value, 'Les vers', 'le sondage n’efface pas le nom');
  await enSilence(async () => { soumettre(eq.querySelector('form')); await stabiliser(); });
  assert.match(message(page), /porte déjà ce nom/);
  assert.equal(eq.querySelector('[name="nom"]').value, 'Les vers');

  s.post = () => null;
  s.etat = etat({ mode_equipes: 'autonome', equipe: { id: 6, nom: 'Bio', couleur: '#1e6e3e' } });
  soumettre(eq.querySelector('form'));
  await stabiliser();
  assert.deepEqual(corpsDe(envois(reseau).at(-1)), { token: 'J1', nom: 'Les vers' });
  assert.equal(eq.hidden, true);
  assert.ok(page.querySelector('.sl'));
});

test('équipes libres : complète grisée, choix, changement en cours d’atelier et retour', async () => {
  const liste = Array.from({ length: 8 }, (_, i) => EQUIPE(i + 1, 'Équipe ' + (i + 1), { complete: i === 0, couleur: i === 1 ? 'red;x' : '#c04f2e' }));
  const s = { etat: etat({ mode_equipes: 'libre' }), equipes: { equipes: /** @type {object[]} */ ([]), mode: 'libre', peut_creer: false, equipes_max: 0 } };
  const reseau = serveur(s);
  const page = await monter({ jeton: 'J1' });
  const eq = page.querySelector('cs-equipe-atelier');
  assert.match(eq.textContent, /pas encore créées/);
  s.equipes = { ...s.equipes, equipes: liste };
  await tour();
  const choix = () => eq.querySelectorAll('[data-equipe]');
  assert.equal(choix().length, 8);
  assert.equal(choix()[0].disabled, true);
  assert.equal(choix()[1].hasAttribute('style'), false, 'couleur douteuse écartée');
  assert.equal(choix()[2].getAttribute('style'), 'border-left-color: #c04f2e');

  const recherche = eq.querySelector('[name="recherche"]');
  recherche.saisir('pe 3');
  assert.deepEqual(choix().map((/** @type {any} */ b) => b.dataset.equipe), ['3']);
  assert.equal(eq.querySelector('[name="recherche"]'), recherche, 'le champ n’est pas recréé à chaque lettre');

  s.etat = etat({ mode_equipes: 'libre', equipe: { id: 3, nom: 'Équipe 3', couleur: '#c04f2e' } });
  choix()[0].click();
  await stabiliser();
  assert.deepEqual(corpsDe(envois(reseau).at(-1)), { token: 'J1', equipe_id: '3' });
  assert.ok(page.querySelector('.sl'));
  assert.equal(page.querySelector('.evt-eq').textContent, '— Équipe 3 ✎');

  page.querySelector('[data-action="equipe"]').click();
  await stabiliser();
  assert.equal(eq.hidden, false);
  eq.querySelector('[data-action="fermer"]').click();
  await stabiliser();
  assert.equal(eq.hidden, true);
  assert.ok(page.querySelector('.sl'), 'retour à la slide, sans changer');
  assert.equal(envois(reseau).length, 1);
});
