/* ============================================================================
   La version simple de l'écran des participants (/evenement-simple) et le
   renvoi automatique : lisibles par un vieux navigateur, tous les types de
   slides, le jeton, et rien demandé à YouTube ou Vimeo.
   ============================================================================ */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { afterEach, mock, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { FauxElement, installerFauxDom } from './faux-dom.mjs';

const FRONT = new URL('../../services/web/front/', import.meta.url);
const lire = (/** @type {string} */ f) => readFileSync(new URL(f, FRONT), 'utf8');
const SCRIPT = lire('assets/simple/evenement.js');
const RENVOI = lire('assets/simple/renvoi.js');
const PAGE = lire('evenement-simple.html');

// Ce que le script demande au DOM et que les composants n'utilisent pas.
const dom = installerFauxDom();
const g = /** @type {any} */ (globalThis);
const proto = /** @type {any} */ (FauxElement.prototype);
proto.getElementsByTagName = function (/** @type {string} */ nom) { return this.querySelectorAll(nom); };
proto.removeChild = function (/** @type {any} */ n) { if (typeof n === 'string') this.noeuds.shift(); else n.remove(); return n; };
g.document.createTextNode = (/** @type {string} */ t) => t;

const id = (/** @type {string} */ i) => g.document.getElementById(i);
const visible = (/** @type {string} */ i) => id(i).style.display !== 'none';
const ecran = () => id('ecran');
const boutons = () => ecran().getElementsByTagName('button');
const bouton = (/** @type {string} */ t) => boutons().find((/** @type {any} */ b) => b.textContent.includes(t));
const jeton = () => g.localStorage.getItem('evt_token');

/** @type {{ methode: string, adresse: string, corps: string | null }[]} */
let appels = [];
const envois = () => appels.filter((a) => a.methode === 'POST');
const champs = (/** @type {any} */ a) => Object.fromEntries(new URLSearchParams(a.corps));

/** @param {any} s  l'état du serveur, qu'un test change entre deux tours */
function serveur(s) {
  appels = [];
  g.XMLHttpRequest = class {
    readyState = 0;
    status = 0;
    responseText = '';
    /** @type {() => void} */ onreadystatechange = () => {};
    #a = { methode: '', adresse: '', corps: /** @type {string | null} */ (null) };
    open(/** @type {string} */ methode, /** @type {string} */ adresse) { this.#a = { methode, adresse, corps: null }; }
    setRequestHeader() {}
    send(/** @type {string | null} */ corps) {
      this.#a.corps = corps;
      appels.push(this.#a);
      const r = s.panne ? null : repondre(s, this.#a);
      queueMicrotask(() => {
        this.readyState = 4;
        if (r) { this.status = r.error === 'session_perdue' ? 403 : 200; this.responseText = JSON.stringify(r); }
        this.onreadystatechange();
      });
    }
  };
}
/** @param {any} s @param {any} a */
function repondre(s, a) {
  if (a.methode === 'POST') return (s.post && s.post(a)) || { ok: true };
  if (a.adresse.includes('verifier_code')) return { ok: true, titre: 'Atelier <b>A</b>', lieu: 'Salle 3', date: '2026-03-12 14:00:00', ouvert: true };
  if (s.erreur) return { error: s.erreur };
  if (a.adresse.includes('action=equipes')) return s.equipes;
  if (a.adresse.includes('action=classement')) return s.classement;
  return structuredClone(s.etat);
}

/** @param {object} slide @param {object} [plus] */
const etat = (slide, plus = {}) => ({
  participant: { nom: 'Léa', points: 5 }, evenement: { titre: 'A', statut: 'en_cours', mode: 'commun' }, mode_equipes: 'aucun',
  ecran: 'slide', slide: { id: 1, titre: '', points: 10, contenu: {}, ...slide }, repond: true, ma_reponse: null, ...plus,
});
const QUIZ = { type: 'quiz', contenu: { question: 'Au compost ?', options: ['Viande', 'Épluchures'] } };

async function attendre() { for (let i = 0; i < 2; i++) await dom.stabiliser(); }
async function tour() { mock.timers.tick(2500); await attendre(); }

/** Ouvre la page. @param {any} s @param {{ jeton?: string, adresse?: string }} [options] */
async function ouvrir(s, { jeton: j = 'J1', adresse = '/evenement-simple' } = {}) {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setInterval'] });
  dom.vider();
  serveur(s);
  dom.aller(adresse);
  if (j) g.localStorage.setItem('evt_token', j);
  const corps = PAGE.replace(/<!--[\s\S]*?-->/g, '').replace(/[\s\S]*<body>|<\/body>[\s\S]*/g, '').replace(/<(script|noscript)\b[\s\S]*?<\/\1>/g, '');
  dom.monter('<div>' + corps + '</div>');
  new Function(SCRIPT)();
  await attendre();
}

afterEach(async () => {
  mock.timers.reset();
  dom.vider();
  await dom.stabiliser();
});

// ── Lisible par un vieux navigateur ─────────────────────────────────────────

test('vieux navigateurs : scripts en ES5, sans fonction récente ; feuille sans CSS récent', () => {
  // L'analyseur livré avec Node, réglé sur la grammaire de 2009.
  const analyse = "const a = require('internal/deps/acorn/acorn/dist/acorn');"
    + "for (const f of process.argv.slice(1)) a.parse(require('fs').readFileSync(f, 'utf8'), { ecmaVersion: 5 });";
  const fichiers = ['evenement.js', 'renvoi.js'].map((f) => fileURLToPath(new URL('assets/simple/' + f, FRONT)));
  const r = spawnSync(process.execPath, ['--no-warnings', '--expose-internals', '-e', analyse, ...fichiers], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);

  for (const source of [SCRIPT, RENVOI]) {
    const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
    const recent = code.match(/\bfetch\(|\bPromise\b|URLSearchParams|innerHTML|\.(includes|find|closest|append|prepend|replaceWith|startsWith|padStart|matches|dataset|before|after)\b|Object\.(assign|entries|values)|\b(alert|confirm|prompt)\(/);
    assert.equal(recent && recent[0], null);
  }
  const css = lire('assets/simple/evenement.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const recent = css.match(/var\(|display:\s*grid|\bgap:|inset:|clamp\(|min\(|max\(|aspect-ratio|dvh|:is\(|:has\(|:not\(/);
  assert.equal(recent && recent[0], null);
});

test('tous les types de slide du serveur ont leur rendu', () => {
  const php = readFileSync(new URL('../../services/evenements-api/evenements/_slides.php', import.meta.url), 'utf8');
  const registre = php.slice(php.indexOf('function slides_registre'), php.indexOf('function slide_type_valide'));
  const types = [...registre.matchAll(/^\s+'(\w+)'\s*=> \['nom'/gm)].map((m) => m[1]);
  assert.ok(types.length >= 15);
  const rendus = SCRIPT.slice(SCRIPT.indexOf('var RENDUS = {'), SCRIPT.indexOf('function dessinerSlide'));
  for (const type of types) assert.match(rendus, new RegExp('^    ' + type + ': ', 'm'), 'type « ' + type + ' » : ajouter une fonction dans RENDUS (assets/simple/evenement.js)');
});

// ── Rejoindre, jeton ────────────────────────────────────────────────────────

test('rejoindre : code du QR, pseudo, même jeton que la page normale', async () => {
  const s = { etat: etat(QUIZ), post: (/** @type {any} */ a) => (a.adresse.includes('rejoindre') ? { ok: true, token: 'NEUF' } : null) };
  await ouvrir(s, { jeton: '', adresse: '/evenement-simple?code=abc123' });
  assert.equal(id('code').value, 'ABC123');
  id('formCode').onsubmit();
  await attendre();
  assert.ok(visible('zoneNom'));
  assert.equal(id('evtTitre').textContent, 'Atelier <b>A</b>');
  assert.equal(id('evtInfos').textContent, 'Salle 3 · 12/03/2026 à 14:00');
  id('nom').value = ' Léa & co ';
  id('formNom').onsubmit();
  id('formNom').onsubmit();
  await attendre();
  assert.equal(envois().length, 1);
  assert.deepEqual(champs(envois()[0]), { code: 'ABC123', nom_affiche: 'Léa & co' });
  assert.equal(jeton(), 'NEUF');
  assert.ok(visible('zoneAtelier') && !visible('entete'));
  assert.equal(id('qui').textContent, 'Léa · 5 pts');
});

test('jeton : coupure gardée, session perdue ou atelier fini oubliés, sortie confirmée dans la page', async () => {
  const s = { etat: etat(QUIZ), panne: true };
  await ouvrir(s);
  for (let i = 0; i < 3; i++) await tour();
  assert.match(id('msg').textContent, /Recharge la page/);
  assert.equal(jeton(), 'J1');

  await ouvrir({ erreur: 'session_perdue' });
  assert.equal(id('msg').textContent, 'Ta session a expiré, entre à nouveau le code.');
  assert.equal(jeton(), null);

  const fini = { etat: /** @type {any} */ (etat(QUIZ)) };
  await ouvrir(fini);
  fini.etat = { ...etat(QUIZ), sortir: true, motif: "L'atelier est terminé." };
  await tour();
  assert.equal(id('msg').textContent, "L'atelier est terminé.");
  assert.equal(jeton(), null);

  await ouvrir({ etat: etat(QUIZ) });
  id('btnQuitter').onclick();
  assert.ok(visible('confirmation'));
  id('btnRester').onclick();
  assert.equal(jeton(), 'J1');
  id('btnPartir').onclick();
  assert.equal(jeton(), null);
});

// ── Slides ──────────────────────────────────────────────────────────────────

test('quiz : un seul envoi, correction, saisie jamais effacée par le sondage', async () => {
  const corrige = { id: 1, type: 'quiz', titre: '', points: 10, contenu: { ...QUIZ.contenu, correct: 1, explication: 'Parce que.' } };
  const s = { etat: etat(QUIZ), post: () => ({ ok: true, slide: corrige, ma_reponse: { reponse: 0, points: 0, correct: false }, points_total: 5 }) };
  await ouvrir(s);
  const premier = boutons()[0];
  await tour();
  assert.equal(boutons()[0], premier);
  mock.timers.tick(2500); // un sondage part juste avant la réponse
  premier.onclick();
  assert.ok(boutons().every((/** @type {any} */ b) => b.disabled));
  await attendre();
  assert.deepEqual(champs(envois()[0]), { token: 'J1', slide_id: '1', reponse: '0' });
  assert.deepEqual(boutons().map((/** @type {any} */ b) => b.textContent), ['✕ Viande', '✓ Épluchures']);
  assert.match(ecran().textContent, /❌ Raté.*Parce que\./);
});

test('réponses envoyées : mêmes valeurs que la page normale', async () => {
  const s = { etat: /** @type {any} */ (null), post: () => ({ error: 'Refus de test.' }) };
  const derniere = () => champs(envois().at(-1)).reponse;
  const cas = async (/** @type {object} */ slide) => { s.etat = etat(slide); await ouvrir(s); };

  await cas({ type: 'vrai_faux', contenu: { question: 'Q' } });
  bouton('Faux').onclick();
  await attendre();
  assert.equal(derniere(), '0');
  assert.equal(id('msg').textContent, 'Refus de test.');
  assert.equal(bouton('Vrai').disabled, false, 'refusée : on peut répondre à nouveau');

  await cas({ type: 'quiz', contenu: { question: 'Q', options: ['A', 'B', 'C'], multiple: true } });
  id('valider').onclick();
  assert.equal(envois().length, 0, 'rien de coché');
  bouton('A').onclick();
  bouton('C').onclick();
  id('valider').onclick();
  assert.equal(derniere(), '[0,2]');

  await cas({ type: 'estimation', contenu: { question: 'Q', unite: 'kg' } });
  ecran().getElementsByTagName('input')[0].value = '12.5';
  id('valider').onclick();
  assert.equal(derniere(), '12.5');

  await cas({ type: 'question_ouverte', contenu: { question: 'Q' } });
  ecran().getElementsByTagName('textarea')[0].value = ' Un "bac" ';
  id('valider').onclick();
  assert.equal(derniere(), JSON.stringify('Un "bac"'));

  await cas({ type: 'jeu', contenu: { jeu: 'compost-ou-pas', items: [{ nom: 'Banane' }, { nom: 'Verre' }] } });
  ecran().getElementsByTagName('select')[0].value = 'oui';
  id('valider').onclick();
  assert.equal(derniere(), '["oui",""]');

  await cas({ type: 'jeu', contenu: { jeu: 'temps-decompo', items: [{ nom: 'Trognon' }] } });
  ecran().getElementsByTagName('input')[0].value = '60';
  id('valider').onclick();
  assert.equal(derniere(), '[60]');

  await cas({ type: 'jeu', contenu: { jeu: 'mot-mystere', items: [{ nom: 'Il aère la terre', lettres: ['R', 'V', 'E'] }] } });
  assert.match(ecran().textContent, /R V E/);
  assert.doesNotMatch(ecran().textContent, /accents/);
  ecran().getElementsByTagName('input')[0].value = ' ver ';
  id('valider').onclick();
  assert.equal(derniere(), '["VER"]');
});

test('mot-mystère : accents demandés à l’écran, et rendus quand il n’y a pas de doute', async () => {
  const s = { etat: etat({ type: 'jeu', contenu: { jeu: 'mot-mystere', items: [{ nom: 'x', lettres: ['È', 'T', 'M', 'S', 'S', 'Y', 'O', 'C', 'S', 'É', 'E'] }] } }), post: () => ({ error: 'x x' }) };
  await ouvrir(s);
  ecran().getElementsByTagName('input')[0].value = 'écosystème';
  id('valider').onclick();
  assert.equal(champs(envois()[0]).reponse, '["ÉCOSYSTÈME"]');
  s.etat = etat({ type: 'jeu', contenu: { jeu: 'mot-mystere', items: [{ nom: 'x', lettres: ['É', 'B', 'B', 'É'] }] } });
  await ouvrir(s);
  assert.match(ecran().textContent, /Écris bien les accents/);
  ecran().getElementsByTagName('input')[0].value = 'bebe';
  id('valider').onclick();
  assert.equal(champs(envois()[0]).reponse, '["BÉBÉ"]');
});

test('vidéo de plateforme : un lien, prévenu, et rien demandé à YouTube ou Vimeo', async () => {
  await ouvrir({ etat: etat({ type: 'media', contenu: { media_type: 'video', url: 'https://youtu.be/abcdef123?si=suivi' } }, { repond: false }) });
  const lien = ecran().getElementsByTagName('a').find((/** @type {any} */ a) => /YouTube/.test(a.textContent));
  assert.equal(lien.href, 'https://www.youtube.com/watch?v=abcdef123', 'reconstruit : sans paramètre de suivi');
  assert.equal(lien.rel, 'noopener noreferrer');
  assert.equal(lien.target, '_blank');
  assert.match(ecran().textContent, /Rien n'est chargé tant que tu n'ouvres pas le lien.*peut déposer des cookies/);
  for (const nom of ['iframe', 'video', 'img', 'script']) assert.equal(ecran().getElementsByTagName(nom).length, 0, nom);
  assert.ok(appels.every((a) => a.adresse.startsWith('/api/evenements/')));
  // Aucune ressource d'un autre site dans la page elle-même.
  assert.doesNotMatch(PAGE.replace(/<!--[\s\S]*?-->/g, ''), /(?:src|href)="(?:https?:)?\/\//);

  await ouvrir({ etat: etat({ type: 'media', contenu: { media_type: 'video', url: '/x.mp4' } }, { repond: false }) });
  assert.equal(ecran().getElementsByTagName('video')[0].src, '/x.mp4');
});

test('autres slides : affichage, classement avec sa propre ligne, type inconnu', async () => {
  const voir = async (/** @type {object} */ slide, /** @type {object} */ s = {}) => {
    await ouvrir({ etat: etat(slide, { repond: false }), ...s });
    return ecran().textContent;
  };
  assert.match(await voir({ type: 'texte', titre: '<b>T</b>', contenu: { corps: 'Corps' } }), /<b>T<\/b>Corps/);
  assert.match(await voir({ type: 'sommaire', contenu: { sections: [{ nom: 'Un', etat: 'passee' }, { nom: 'Deux', etat: 'courante' }] } }), /✓ Un▶ Deux/);
  assert.match(await voir({ type: 'defi', contenu: { consigne: 'Trouve un ver' } }), /Trouve un ver/);
  assert.match(await voir({ type: 'encouragement', contenu: { message: 'Bravo', montrer_score: true } }), /Bravo5 points pour l'instant/);
  assert.match(await voir({ type: 'nouveau', titre: 'Surprise' }), /Surprise/);
  const classement = { joueurs: [{ nom: 'Max', points: 30, rang: 1 }], moi: { nom: 'Léa', points: 5, rang: 9, moi: true }, nb_joueurs: 12, equipes: [], nb_equipes: 0 };
  assert.match(await voir({ type: 'classement', contenu: { portee: 'individuel' } }, { classement }), /1\. Max — 30 pts…9\. Léa \(toi\) — 5 pts\+ 10 de plus/);
});

test('parcours individuel : temps de lecture, puis « Suivant » une seule fois', async () => {
  const ind = { evenement: { titre: 'A', statut: 'en_cours', mode: 'individuel' }, index: 0, total: 2, repond: false };
  await ouvrir({ etat: etat({ type: 'texte', contenu: { corps: 'x' } }, ind) });
  assert.deepEqual([id('suivant').disabled, id('suivant').textContent], [true, 'Suivant → 4']);
  mock.timers.tick(4000);
  assert.equal(id('suivant').disabled, false);
  id('suivant').onclick();
  assert.equal(id('suivant').disabled, true);
  await attendre();
  assert.equal(envois()[0].adresse, '/api/evenements/live.php?action=suivant');
  await ouvrir({ etat: etat(QUIZ, { ...ind, repond: true }) });
  assert.equal(id('suivant').textContent, 'Réponds pour continuer');
});

test('équipes : création, liste vivante, complète grisée, choix', async () => {
  const e = (/** @type {number} */ i, /** @type {object} */ plus = {}) => ({ id: i, nom: 'Équipe ' + i, couleur: '#fff', membres: 1, complete: false, mienne: false, ...plus });
  const s = { etat: etat(QUIZ, { mode_equipes: 'autonome' }), equipes: { equipes: /** @type {any[]} */ ([]), mode: 'autonome', peut_creer: true, equipes_max: 0 } };
  await ouvrir(s);
  assert.equal(bouton('Rejoindre').disabled, true);
  s.equipes = { ...s.equipes, equipes: [e(1, { complete: true }), e(2)] };
  await tour();
  assert.equal(bouton('Rejoindre').disabled, false);

  bouton('Créer').onclick();
  await attendre();
  id('nomEquipe').value = 'Les vers';
  await tour();
  assert.equal(id('nomEquipe').value, 'Les vers', 'le sondage n’efface pas la saisie');
  bouton('Retour').onclick();
  await attendre();
  bouton('Rejoindre').onclick();
  await attendre();
  assert.equal(bouton('Équipe 1').disabled, true);
  const deux = bouton('Équipe 2');
  await tour();
  assert.equal(bouton('Équipe 2'), deux, 'pas de redessin sous le doigt');
  s.etat = etat(QUIZ, { mode_equipes: 'autonome', equipe: { id: 2, nom: 'Équipe 2' } });
  deux.onclick();
  await attendre();
  assert.deepEqual(champs(envois()[0]), { token: 'J1', equipe_id: '2' });
  assert.ok(bouton('Viande'), 'retour à la slide');
  assert.match(id('qui').textContent, /Équipe 2 \(changer\)/);
});

// ── Le renvoi ───────────────────────────────────────────────────────────────

test('renvoi : page non démarrée → version simple, code gardé ; page démarrée → rien', () => {
  const essayer = (/** @type {{ definie?: boolean, sansElements?: boolean, secours?: boolean }} */ { definie = false, sansElements = false, secours = false }) => {
    /** @type {string[]} */ const allees = [];
    /** @type {() => void} */ let plusTard = () => {};
    /** @type {() => void} */ let charge = () => {};
    const window = { customElements: sansElements ? undefined : { get: () => (definie ? class {} : undefined) }, addEventListener: (/** @type {string} */ _t, /** @type {() => void} */ f) => { charge = f; } };
    new Function('window', 'document', 'location', 'setTimeout', RENVOI)(window,
      { readyState: 'loading', getElementsByClassName: () => (secours ? [{}] : []) },
      { search: '?code=ABC', replace: (/** @type {string} */ a) => allees.push(a) },
      (/** @type {() => void} */ f) => { plusTard = f; });
    assert.deepEqual(allees, [], 'jamais avant la fin du chargement');
    charge();
    plusTard();
    return allees;
  };
  assert.deepEqual(essayer({ sansElements: true }), ['/evenement-simple?code=ABC']);
  assert.deepEqual(essayer({ definie: false }), ['/evenement-simple?code=ABC']);
  assert.deepEqual(essayer({ definie: true, secours: true }), ['/evenement-simple?code=ABC']);
  assert.deepEqual(essayer({ definie: true }), []);
  assert.match(lire('evenement-v2.html'), /<script src="\/assets\/simple\/renvoi\.js"><\/script>/);
});
