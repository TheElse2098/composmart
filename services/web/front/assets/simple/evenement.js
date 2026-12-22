/* ============================================================================
   evenement.js — l'écran des participants d'un atelier, en version simple
   (/evenement-simple), pour les navigateurs trop anciens pour la page normale
   (iOS avant 15, vieux Android). assets/simple/renvoi.js y mène tout seul.

   Mêmes API, même jeton (`evt_token`), mêmes règles que ui/pages/evenement/ ;
   sans thème ni animation. Elle ne partage AUCUN code avec le reste du site :
   c'est ce qui la garde lisible par un navigateur de 2016.

   À respecter en modifiant ce fichier :
     - JavaScript de 2009 (ES5) : ni `const`, ni `=>`, ni `${}`, ni `fetch` ;
     - tout texte passe par textContent, jamais par innerHTML ;
     - un type de slide = une fonction dans RENDUS.
   tests/front/evenement-simple.test.mjs vérifie les trois.
   ============================================================================ */
(function () {
  'use strict';

  var API = '/api/evenements/';
  var CLE = 'evt_token';
  var SONDAGE = 2500;
  var DELAI = 8000;        // au-delà, un sondage sans réponse n'en bloque plus un autre
  var ECHECS_MAX = 4;
  var LECTURE = 4;         // secondes de lecture avant « Suivant »
  var COUPURE = "Connexion perdue avec l'atelier.";

  var jeton = '', code = '';
  var horloge = null, compte = null;
  var parti = 0, servi = 0, depart = 0, echecs = 0;
  var enAtelier = false, etat = null, signature = '', changerEquipe = false;
  var equipe = { vue: 'liste', autonome: false, recherche: '', vu: '', envoi: false };

  // ── Petits outils ─────────────────────────────────────────────────────────

  function $(id) { return document.getElementById(id); }
  function montrer(id, oui) { $(id).style.display = oui ? '' : 'none'; }
  function vider(n) { while (n.firstChild) n.removeChild(n.firstChild); }

  /** Un élément. contenu : un texte, un élément, ou une liste des deux. */
  function el(nom, classe, contenu) {
    var n = document.createElement(nom);
    if (classe) n.className = classe;
    ajouter(n, contenu);
    return n;
  }
  function ajouter(n, contenu) {
    var i;
    if (contenu === null || contenu === undefined || contenu === false || contenu === '') return;
    if (Object.prototype.toString.call(contenu) === '[object Array]') {
      for (i = 0; i < contenu.length; i++) ajouter(n, contenu[i]);
    } else if (typeof contenu === 'object') n.appendChild(contenu);
    else n.appendChild(document.createTextNode(String(contenu)));
  }
  function bouton(texte, classe, action) {
    var b = el('button', classe, texte);
    b.type = 'button';
    b.onclick = action;
    return b;
  }
  function champ(type, indication, max) {
    var i = document.createElement(type === 'textarea' ? 'textarea' : 'input');
    if (type !== 'textarea') i.setAttribute('type', type);
    if (indication) i.setAttribute('placeholder', indication);
    if (max) i.setAttribute('maxlength', String(max));
    i.setAttribute('autocomplete', 'off');
    return i;
  }

  function lireJeton() { try { return localStorage.getItem(CLE) || ''; } catch (e) { return ''; } }
  function garderJeton(v) { try { localStorage.setItem(CLE, v); } catch (e) { /* navigation privée */ } }
  function oublierJeton() { try { localStorage.removeItem(CLE); } catch (e) { /* idem */ } }

  function message(texte, ok) {
    var m = $('msg');
    m.textContent = texte;
    m.className = ok ? 'msg ok' : 'msg ko';
    montrer('msg', !!texte);
  }

  function parametres(champs) {
    var liste = [], k;
    for (k in champs) {
      if (Object.prototype.hasOwnProperty.call(champs, k)) liste.push(encodeURIComponent(k) + '=' + encodeURIComponent(champs[k]));
    }
    return liste.join('&');
  }

  /**
   * Appelle l'API. suite(erreur, donnees) ; erreur : { texte, code }, où code
   * est ce qu'a dit le serveur, vide si c'est une simple coupure.
   */
  function appeler(methode, fichier, action, champs, suite) {
    var x = new XMLHttpRequest(), fini = false;
    var corps = parametres(champs);
    function finir(erreur, d) { if (!fini) { fini = true; suite(erreur, d); } }
    x.onreadystatechange = function () {
      var d = null;
      if (x.readyState !== 4) return;
      try { d = JSON.parse(x.responseText); } catch (e) { d = null; }
      if (!d || typeof d !== 'object') finir({ code: '', texte: 'Erreur réseau, réessaie.' });
      else if (d.error || d.ok === false || x.status >= 400) {
        // Un code (« session_perdue ») n'est pas une phrase à montrer.
        finir({ code: d.error || 'refus', texte: d.error && !/^\w+$/.test(d.error) ? d.error : 'Le serveur a refusé la demande.' });
      } else finir(null, d);
    };
    x.open(methode, API + fichier + '?action=' + action + (methode === 'GET' && corps ? '&' + corps : ''), true);
    if (methode === 'POST') x.setRequestHeader('Content-Type', 'application/x-www-form-urlencoded; charset=UTF-8');
    x.send(methode === 'POST' ? corps : null);
  }

  // ── Code, puis pseudo ─────────────────────────────────────────────────────

  function etape(nom) {
    montrer('zoneCode', nom === 'code');
    montrer('zoneNom', nom === 'nom');
    montrer('zoneAtelier', nom === 'atelier');
    montrer('barre', nom === 'atelier');
    montrer('entete', nom !== 'atelier');
  }

  function occuper(b, texte) {
    var avant = b.textContent;
    b.disabled = true;
    b.textContent = texte;
    return function () { b.disabled = false; b.textContent = avant; };
  }

  function dateFr(sql) {
    var m = String(sql || '').match(/^(\d+)-(\d+)-(\d+)[ T](\d+):(\d+)/);
    return m ? m[3] + '/' + m[2] + '/' + m[1] + ' à ' + m[4] + ':' + m[5] : '';
  }

  function verifierCode() {
    var liberer, saisie = $('code').value;
    if ($('btnCode').disabled) return;
    message('');
    liberer = occuper($('btnCode'), 'Vérification…');
    appeler('GET', 'rejoindre.php', 'verifier_code', { code: saisie }, function (erreur, d) {
      var infos = [];
      liberer();
      if (erreur) { message(erreur.texte); return; }
      code = saisie.replace(/\s+/g, '').toUpperCase();
      if (d.lieu) infos.push(d.lieu);
      if (d.date) infos.push(dateFr(d.date));
      $('evtTitre').textContent = d.titre;
      $('evtInfos').textContent = infos.join(' · ');
      etape('nom');
    });
  }

  function rejoindre() {
    var liberer;
    if ($('btnNom').disabled) return;
    message('');
    liberer = occuper($('btnNom'), 'Inscription…');
    appeler('POST', 'rejoindre.php', 'rejoindre', { code: code, nom_affiche: $('nom').value.replace(/^\s+|\s+$/g, '') }, function (erreur, d) {
      liberer();
      if (erreur) { message(erreur.texte); return; }
      jeton = d.token;
      garderJeton(jeton);
      nettoyerAdresse();
      suivreAtelier();
    });
  }

  function nettoyerAdresse() {
    if (location.search && window.history && history.replaceState) history.replaceState(null, '', location.pathname);
  }

  // ── Suivre l'atelier ──────────────────────────────────────────────────────

  function suivreAtelier() {
    enAtelier = false;
    echecs = 0;
    changerEquipe = false;
    if (horloge) clearInterval(horloge);
    horloge = setInterval(tour, SONDAGE);
    relancer();
  }

  /** Les sondages déjà partis datent d'avant l'action : ils ne serviront pas. */
  function perimer() { servi = parti; depart = 0; }
  function relancer() { perimer(); signature = ''; tour(); }

  function tour() {
    var numero;
    if (!jeton) return;
    if (depart && new Date().getTime() - depart < DELAI) return;
    parti++;
    numero = parti;
    depart = new Date().getTime();
    appeler('GET', 'live.php', 'etat', { token: jeton }, function (erreur, d) {
      if (numero === parti) depart = 0;
      if (numero <= servi) return;
      servi = numero;
      if (erreur) { echouer(erreur); return; }
      if (d.sortir) { quitter(d.motif || "L'atelier est terminé.", true, false); return; }
      echecs = 0;
      if (!enAtelier) {
        enAtelier = true;
        message('');
        etape('atelier');
      }
      afficher(d);
    });
  }

  function echouer(erreur) {
    if (erreur.code === 'session_perdue') {
      quitter('Ta session a expiré, entre à nouveau le code.', true, false);
      return;
    }
    echecs++;
    if (echecs < ECHECS_MAX && (enAtelier || !erreur.code)) return;
    // Une coupure n'efface pas le jeton : recharger la page rend sa place.
    if (erreur.code) quitter(erreur.texte, erreur.code === 'Événement indisponible.', false);
    else quitter(COUPURE + ' Recharge la page pour reprendre ta place.', false, false);
  }

  function quitter(texte, oublier, ok) {
    if (horloge) clearInterval(horloge);
    horloge = null;
    arreterCompte();
    perimer();
    if (oublier) oublierJeton();
    jeton = '';
    code = '';
    enAtelier = false;
    etat = null;
    signature = '';
    vider($('ecran'));
    montrer('confirmation', false);
    nettoyerAdresse();
    $('code').value = '';
    etape('code');
    message(texte, ok);
  }

  function auChoix(mode) { return mode === 'libre' || mode === 'autonome'; }

  function afficher(d) {
    var choix, sig, z = $('ecran');
    etat = d;
    dessinerBarre(d);
    choix = auChoix(d.mode_equipes) && (!d.equipe || changerEquipe);
    // Seul un vrai changement redessine : sinon chaque sondage effacerait la
    // réponse en cours de saisie.
    sig = [choix ? 'equipes' : d.ecran, d.slide ? d.slide.id : 0, d.ma_reponse ? 'R' : '-', d.equipe ? d.equipe.id : 0].join('|');
    if (sig === signature) {
      if (choix) chargerEquipes();
      return;
    }
    signature = sig;
    arreterCompte();
    vider(z);
    if (choix) { ouvrirEquipes(z, d); return; }
    if (d.ecran !== 'slide' || !d.slide) {
      ajouter(z, [el('h2', '', 'Bienvenue ' + d.participant.nom + ' !'), el('p', '', "L'animateur va bientôt démarrer. Garde cet écran ouvert.")]);
      return;
    }
    if (d.slide.type === 'classement' || (d.slide.type === 'fin' && d.slide.contenu.afficher_classement)) {
      appeler('GET', 'live.php', 'classement', { token: jeton }, function (erreur, c) {
        if (signature === sig) dessinerSlide(z, d, erreur ? null : c);
      });
    } else dessinerSlide(z, d, null);
  }

  function dessinerBarre(d) {
    var q = $('qui'), nom = d.equipe ? d.equipe.nom : '';
    var texte = d.participant.nom + ' · ' + (d.participant.points || 0) + ' pts';
    var cle = texte + '|' + nom + '|' + d.mode_equipes;
    if (q.getAttribute('data-vu') === cle) return;
    q.setAttribute('data-vu', cle);
    vider(q);
    ajouter(q, texte);
    if (!nom) return;
    ajouter(q, ' — ');
    if (auChoix(d.mode_equipes)) ajouter(q, bouton(nom + ' (changer)', 'lien', function () { changerEquipe = true; relancer(); }));
    else ajouter(q, nom);
  }

  // ── Les slides, type par type ─────────────────────────────────────────────

  /** Une fonction par type : (contenu, slide, état, classement) → éléments. */
  var RENDUS = {
    titre: function (c, s) { return [el('h2', 'grand', s.titre), c.sous_titre && el('p', '', c.sous_titre)]; },
    texte: function (c, s) { return [el('h2', '', s.titre || 'À retenir'), el('p', 'corps', c.corps)]; },
    anecdote: function (c, s) {
      return [el('p', 'emoji', c.emoji || '💡'), el('h2', '', s.titre || 'Le saviez-vous ?'), el('p', 'corps', c.corps)];
    },
    sommaire: function (c) {
      var i, x, lignes = [], sections = c.sections || [];
      for (i = 0; i < sections.length; i++) {
        x = sections[i];
        lignes.push(el('li', x.etat === 'courante' ? 'moi' : '', (x.etat === 'passee' ? '✓ ' : x.etat === 'courante' ? '▶ ' : '• ') + x.nom));
      }
      return [el('h2', '', 'Sommaire'), el('ul', '', lignes)];
    },
    media: function (c, s) { return [s.titre && el('h2', '', s.titre), media(c), c.legende && el('p', '', c.legende)]; },
    classement: function (c, s, d, clst) { return [el('h2', '', s.titre || 'Où en est-on ?')].concat(classement(clst, c.portee || 'les_deux')); },
    fin: function (c, s, d, clst) {
      return [el('h2', 'grand', s.titre || 'Merci !'), el('p', '', c.message)].concat(c.afficher_classement ? classement(clst, 'les_deux') : []);
    },
    encouragement: function (c, s, d) {
      return [el('p', 'emoji', c.animation === 'confettis' ? '🎉' : '🌱'), el('h2', '', c.message), c.sous_titre && el('p', '', c.sous_titre),
        c.montrer_score && el('p', 'pts', (d.participant.points || 0) + " points pour l'instant")];
    },
    defi: function (c, s) {
      return [el('p', 'emoji', '🎯'), el('h2', '', s.titre || 'À vous de jouer'), el('p', 'corps', c.consigne), el('p', 'aide', "L'animateur attribuera les points.")];
    },
    quiz: choix,
    vrai_faux: choix,
    sondage: choix,
    estimation: function (c, s, d) {
      var i;
      if (d.ma_reponse) return [el('h2', '', c.question), el('p', '', 'Ta réponse : ' + d.ma_reponse.reponse + (c.unite ? ' ' + c.unite : '')), verdict(c, s, d)];
      i = champ('number', 'Ta réponse' + (c.unite ? ' (' + c.unite + ')' : ''));
      i.setAttribute('step', 'any');
      return [el('h2', '', c.question), i, valider(function () { return i.value === '' ? undefined : Number(i.value); })];
    },
    question_ouverte: function (c, s, d) {
      var t;
      if (d.ma_reponse) return [el('h2', '', c.question), el('p', 'corps', 'Ta réponse : ' + d.ma_reponse.reponse), verdict(c, s, d)];
      t = champ('textarea', '', c.max_car || 300);
      return [el('h2', '', c.question), t, valider(function () {
        var v = t.value.replace(/^\s+|\s+$/g, '');
        return v === '' ? undefined : v;
      })];
    },
    jeu: jeu
  };

  function dessinerSlide(z, d, clst) {
    var s = d.slide, c = s.contenu || {};
    vider(z);
    if (s.points) ajouter(z, el('p', 'pts', s.points + ' pts'));
    // Type ajouté depuis : au moins son titre, et l'atelier continue.
    ajouter(z, RENDUS[s.type] ? RENDUS[s.type](c, s, d, clst) : el('h2', '', s.titre || 'Regarde l’écran de la salle'));
    if (d.evenement.mode === 'individuel') suivant(z, d);
  }

  function dans(liste, x) {
    var i;
    for (i = 0; i < (liste || []).length; i++) if (liste[i] === x) return true;
    return false;
  }

  /** Quiz, vrai/faux, sondage : une liste de boutons. */
  function choix(c, s, d) {
    var vf = s.type === 'vrai_faux', multi = s.type === 'quiz' && !!c.multiple, rep = d.ma_reponse;
    var options = vf ? ['Vrai', 'Faux'] : (c.options || []);
    var boutons = [], coches = [], i;

    function un(i) {
      var valeur = vf ? (i === 0 ? 1 : 0) : i, choisi, juste, b;
      if (rep) {
        choisi = multi ? dans(rep.reponse, i) : vf ? !!rep.reponse === (i === 0) : rep.reponse === i;
        juste = s.type !== 'sondage' && (multi ? dans(c.correct, i) : vf ? !!c.correct === (i === 0) : c.correct === i);
        b = bouton((juste ? '✓ ' : choisi && s.type !== 'sondage' ? '✕ ' : '') + options[i], 'choix' + (juste ? ' juste' : choisi ? (s.type === 'sondage' ? ' choisi' : ' faux') : ''), null);
        b.disabled = true;
        return b;
      }
      b = bouton(options[i], 'choix', function () {
        if (!multi) { envoyer(valeur); return; }
        coches[i] = !coches[i];
        b.className = coches[i] ? 'choix choisi' : 'choix';
      });
      return b;
    }

    for (i = 0; i < options.length; i++) boutons.push(un(i));
    return [el('h2', '', c.question), boutons, rep ? verdict(c, s, d) : multi && valider(function () {
      var k, v = [];
      for (k = 0; k < options.length; k++) if (coches[k]) v.push(k);
      return v.length ? v : undefined;
    })];
  }

  function sansAccent(l) { return l.normalize ? l.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : l; }

  /** Mot tapé → le même, avec les lettres proposées : « bebe » vaut « BÉBÉ ».
   *  Un mot qui mêle E et É reste ambigu (seul le serveur connaît l'ordre) :
   *  l'écran demande alors d'écrire les accents. */
  function recomposer(mot, lettres) {
    var reste = lettres.slice(0), sortie = '', i, k, l, rang;
    mot = mot.replace(/^\s+|\s+$/g, '').toUpperCase();
    for (i = 0; i < mot.length; i++) {
      l = mot.charAt(i);
      rang = -1;
      for (k = 0; k < reste.length && rang < 0; k++) if (reste[k] === l) rang = k;
      for (k = 0; k < reste.length && rang < 0; k++) if (sansAccent(reste[k]) === sansAccent(l)) rang = k;
      sortie += rang < 0 ? l : reste.splice(rang, 1)[0];
    }
    return sortie;
  }

  function accentue(lettres) {
    var mot = lettres.join('');
    return sansAccent(mot) !== mot;
  }

  function jeu(c, s, d) {
    var items = c.items || [], blocs = [], saisies = [], i;
    var noms = { oui: '✅ Oui', attention: '⚠️ Prudence', non: '❌ Non' };
    var rep = d.ma_reponse && d.ma_reponse.reponse;

    function libelle(v) {
      if (c.jeu === 'compost-ou-pas') return noms[v] || '—';
      if (c.jeu === 'temps-decompo') return v + ' j';
      return v || '—';
    }
    function un(it, i) {
      var titre = (it.emoji ? it.emoji + ' ' : '') + it.nom, saisie, k, o, mien, bon, attendu;
      if (rep) {
        mien = rep[i];
        attendu = c.jeu === 'compost-ou-pas' ? it.cat : c.jeu === 'temps-decompo' ? it.jours : it.mot;
        // Même tolérance que le serveur : la moitié de la durée, un jour au moins.
        bon = c.jeu === 'temps-decompo' ? Math.abs(Number(mien) - attendu) <= Math.max(1, attendu * 0.5)
          : String(mien || '').toUpperCase() === String(attendu).toUpperCase();
        return el('p', bon ? 'choix juste' : 'choix faux', (bon ? '✓ ' : '✕ ') + titre + ' : ' + libelle(attendu) + (bon ? '' : ' (ta réponse : ' + libelle(mien) + ')'));
      }
      if (c.jeu === 'compost-ou-pas') {
        saisie = document.createElement('select');
        for (k in { '': 1, oui: 1, attention: 1, non: 1 }) {
          o = el('option', '', k ? noms[k] : 'Choisis…');
          o.setAttribute('value', k);
          saisie.appendChild(o);
        }
      } else if (c.jeu === 'temps-decompo') saisie = champ('number', 'en jours');
      else saisie = champ('text', 'Lettres : ' + (it.lettres || []).join(' '));
      saisies.push(saisie);
      return el('label', 'bloc', [titre, c.jeu === 'mot-mystere' && el('span', 'lettres', (it.lettres || []).join(' ')), saisie,
        c.jeu === 'mot-mystere' && accentue(it.lettres || []) && el('span', 'aide', 'Écris bien les accents, comme dans les lettres ci-dessus.')]);
    }

    for (i = 0; i < items.length; i++) blocs.push(un(items[i], i));
    return [el('h2', '', s.titre || 'À toi de jouer !'), blocs, rep ? verdict(c, s, d) : valider(function () {
      var k, v = [];
      for (k = 0; k < saisies.length; k++) {
        v.push(c.jeu === 'temps-decompo' ? Number(saisies[k].value || 0)
          : c.jeu === 'mot-mystere' ? recomposer(saisies[k].value, items[k].lettres || [])
          : saisies[k].value);
      }
      return v;
    })];
  }

  function verdict(c, s, d) {
    var r = d.ma_reponse, texte = c.explication || '';
    var titre = s.type === 'sondage' ? 'Merci pour ta réponse' : r.correct === true ? '✅ Bonne réponse !' : r.correct === false ? '❌ Raté' : 'Réponse enregistrée';
    if (s.type === 'estimation' && c.valeur !== undefined) texte = 'La réponse exacte était ' + c.valeur + (c.unite ? ' ' + c.unite : '') + '. ' + texte;
    return el('div', 'verdict', [el('strong', '', titre), r.points > 0 && el('span', 'pts', ' +' + r.points + ' points'), texte && el('p', '', texte)]);
  }

  /* Vidéo YouTube ou Vimeo : un simple lien. La page ne demande rien à la
     plateforme (ni lecteur, ni miniature), donc aucun cookie de sa part ;
     elle n'est contactée que si la personne ouvre le lien, prévenue juste
     au-dessus. noreferrer : elle ne sait pas d'où l'on vient. */
  function media(c) {
    var url = c.url || '', n, a, conf;
    var yt = url.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|live\/|embed\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/);
    var vi = url.match(/vimeo\.com\/(?:video\/)?(\d+)/);
    if (!url) return null;
    if (c.media_type !== 'image' && c.media_type !== 'audio' && (yt || vi)) {
      a = el('a', 'btn', '▶ Ouvrir la vidéo sur ' + (yt ? 'YouTube' : 'Vimeo'));
      a.href = yt ? 'https://www.youtube.com/watch?v=' + yt[1] : 'https://vimeo.com/' + vi[1];
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      conf = el('a', '', 'En savoir plus');
      conf.href = '/confidentialite#tiers';
      conf.target = '_blank';
      return [el('p', 'aide', ['Cette vidéo est hébergée par ' + (yt ? 'YouTube' : 'Vimeo') + ". Rien n'est chargé tant que tu n'ouvres pas le lien. En l'ouvrant, tu quittes Composmart : ce site applique ses propres règles et peut déposer des cookies. ", conf]), a,
        el('p', 'aide', "Reviens ensuite sur cet onglet : l'atelier continue.")];
    }
    if (c.media_type === 'image') { n = el('img', 'media'); n.alt = c.legende || ''; }
    else {
      n = el(c.media_type === 'audio' ? 'audio' : 'video', 'media');
      n.setAttribute('controls', '');
      n.setAttribute('playsinline', '');
    }
    n.src = url;
    return n;
  }

  function classement(c, portee) {
    var sortie = [];
    function liste(titre, lignes, moi, total) {
      var i, vus = [], dedans = false;
      for (i = 0; i < lignes.length; i++) {
        if (lignes[i].moi) dedans = true;
        vus.push(ligne(lignes[i]));
      }
      if (moi && !dedans) { vus.push(el('li', '', '…')); vus.push(ligne(moi)); }
      i = lignes.length + (moi && !dedans ? 1 : 0);
      sortie.push(el('h3', '', titre), el('ul', '', vus));
      if (total > i) sortie.push(el('p', 'aide', '+ ' + (total - i) + ' de plus'));
    }
    function ligne(x) { return el('li', x.moi ? 'moi' : '', x.rang + '. ' + x.nom + (x.moi ? ' (toi)' : '') + ' — ' + x.points + ' pts'); }
    if (c && portee !== 'equipe' && (c.joueurs || []).length) liste('Participants', c.joueurs, c.moi, c.nb_joueurs);
    if (c && portee !== 'individuel' && (c.equipes || []).length) liste('Équipes', c.equipes, c.mon_equipe, c.nb_equipes);
    return sortie.length ? sortie : [el('p', '', "Le classement s'affichera dès les premières réponses.")];
  }

  // ── Répondre, avancer ─────────────────────────────────────────────────────

  /** « Valider » ; lire() rend la réponse, ou undefined s'il n'y a rien. */
  function valider(lire) {
    var b = bouton('Valider', 'btn', function () {
      var v = lire();
      if (v !== undefined) envoyer(v);
    });
    b.id = 'valider';
    return b;
  }

  function figer(oui) {
    var i, liste = $('ecran').getElementsByTagName('button');
    for (i = 0; i < liste.length; i++) liste[i].disabled = oui;
  }

  function envoyer(valeur) {
    var id = etat.slide.id;
    figer(true); // une seule réponse part, même en tapant deux fois
    appeler('POST', 'live.php', 'repondre', { token: jeton, slide_id: id, reponse: JSON.stringify(valeur) }, function (erreur, r) {
      if (!jeton) return;
      if (erreur) {
        if (erreur.code === 'session_perdue') { quitter('Ta session a expiré.', true, false); return; }
        message(erreur.texte);
        relancer();
        return;
      }
      message('');
      if (!etat || !etat.slide || etat.slide.id !== id) { relancer(); return; }
      // La correction arrive avec la réponse. Un sondage parti avant ne la
      // connaît pas : il redessinerait la question.
      perimer();
      signature = '';
      etat.slide = r.slide;
      etat.ma_reponse = r.ma_reponse;
      etat.participant.points = r.points_total;
      afficher(etat);
    });
  }

  function arreterCompte() {
    if (compte) clearInterval(compte);
    compte = null;
  }

  /** Parcours individuel : répondre, écouter jusqu'au bout, ou lire un peu. */
  function suivant(z, d) {
    var b, reste = LECTURE, lecteur;
    if ($('valider')) return; // « Valider » d'abord, « Suivant » après
    b = bouton('', 'btn', function () {
      b.disabled = true;
      appeler('POST', 'live.php', 'suivant', { token: jeton }, function (erreur) {
        if (erreur) { message(erreur.texte); b.disabled = false; return; }
        message('');
        relancer();
      });
    });
    b.id = 'suivant';
    z.appendChild(b);
    function bloquer(motif) { b.disabled = true; b.textContent = motif; }
    function ouvrir() { b.disabled = false; b.textContent = 'Suivant →'; }

    if (d.index >= d.total - 1) { bloquer('🏁 Parcours terminé'); return; }
    if (d.repond && !d.ma_reponse) { bloquer('Réponds pour continuer'); return; }
    lecteur = z.getElementsByTagName('video')[0] || z.getElementsByTagName('audio')[0];
    if (lecteur) {
      bloquer("Écoute jusqu'au bout");
      lecteur.onended = ouvrir;
      lecteur.onerror = ouvrir; // illisible : on ne bloque personne
      lecteur.ontimeupdate = function () {
        if (lecteur.duration && lecteur.currentTime >= lecteur.duration - 1) { lecteur.ontimeupdate = null; ouvrir(); }
      };
      return;
    }
    bloquer('Suivant → ' + reste);
    compte = setInterval(function () {
      reste--;
      if (reste > 0) b.textContent = 'Suivant → ' + reste;
      else { arreterCompte(); ouvrir(); }
    }, 1000);
  }

  // ── Équipes ───────────────────────────────────────────────────────────────

  function ouvrirEquipes(z, d) {
    equipe.autonome = d.mode_equipes === 'autonome';
    equipe.vue = equipe.autonome ? 'accueil' : 'liste';
    equipe.recherche = '';
    equipe.vu = '';
    equipe.envoi = false;
    ajouter(z, [el('h2', '', equipe.autonome ? 'Ton équipe' : 'Choisis ton équipe'), zoneEquipes('Chargement…')]);
    chargerEquipes();
  }
  function zoneEquipes(texte) {
    var n = el('div', '', texte);
    n.id = 'equipes';
    return n;
  }
  function allerEquipe(vue) {
    equipe.vue = vue;
    equipe.recherche = '';
    equipe.vu = '';
    chargerEquipes();
  }
  function finirEquipes() {
    changerEquipe = false;
    relancer();
  }

  function chargerEquipes() {
    // Pendant qu'on tape un nom ou qu'un choix part, rien ne bouge.
    if (equipe.envoi || (equipe.vue === 'creer' && equipe.vu)) return;
    appeler('GET', 'live.php', 'equipes', { token: jeton }, function (erreur, r) {
      var vu;
      if (erreur || equipe.envoi || !$('equipes') || (equipe.vue === 'creer' && equipe.vu)) return;
      vu = equipe.vue + JSON.stringify(r);
      if (vu === equipe.vu) return; // redessiner ferait rater un doigt déjà posé
      equipe.vu = vu;
      dessinerEquipes(r);
    });
  }

  function dessinerEquipes(r) {
    var z = $('equipes'), liste = r.equipes || [], mienne = null, i, b, nom, recherche, lignes;
    var retour = etat && etat.equipe && bouton('← Revenir au parcours', 'btn second', finirEquipes);
    vider(z);
    for (i = 0; i < liste.length; i++) if (liste[i].mienne) mienne = liste[i];

    if (equipe.vue === 'creer') {
      nom = champ('text', 'Les Composteurs', 80);
      nom.id = 'nomEquipe';
      ajouter(z, [el('label', 'bloc', ["Nom de l'équipe", nom]), bouton('Créer et rejoindre', 'btn', function () {
        var v = nom.value.replace(/^\s+|\s+$/g, '');
        if (!v) { message('Donne un nom à ton équipe.'); return; }
        envoyerEquipe('creer_equipe', { token: jeton, nom: v });
      }), bouton('← Retour', 'btn second', function () { allerEquipe('accueil'); })]);
      return;
    }
    if (equipe.vue === 'accueil') {
      b = bouton('Rejoindre une équipe' + (liste.length ? ' (' + liste.length + ')' : " — aucune pour l'instant"), 'btn second', function () { allerEquipe('liste'); });
      b.disabled = !liste.length;
      ajouter(z, [mienne && el('p', '', 'Tu es dans « ' + mienne.nom + ' ». Tu peux en changer quand tu veux.'),
        r.peut_creer ? bouton('Créer une équipe', 'btn', function () { allerEquipe('creer'); })
          : el('p', '', "Le nombre d'équipes est atteint (" + r.equipes_max + ') : rejoins une équipe existante.'),
        b, retour]);
      return;
    }
    if (!liste.length) { ajouter(z, el('p', '', 'Les équipes ne sont pas encore créées. Patiente un instant.')); return; }

    lignes = el('div', '');
    function filtrer() {
      var k, e, q = equipe.recherche.toLowerCase(), n = 0;
      vider(lignes);
      for (k = 0; k < liste.length; k++) {
        e = liste[k];
        if (q && e.nom.toLowerCase().indexOf(q) < 0) continue;
        n++;
        lignes.appendChild(ligneEquipe(e));
      }
      if (!n) ajouter(lignes, el('p', '', 'Aucune équipe à ce nom.'));
    }
    if (liste.length > 6) {
      recherche = champ('text', 'Chercher une équipe');
      recherche.id = 'rechercheEquipe';
      recherche.value = equipe.recherche;
      recherche.oninput = function () { equipe.recherche = recherche.value.replace(/^\s+|\s+$/g, ''); filtrer(); };
      z.appendChild(recherche);
    }
    filtrer();
    ajouter(z, [lignes, equipe.autonome ? bouton('← Retour', 'btn second', function () { allerEquipe('accueil'); }) : retour]);
  }

  function ligneEquipe(e) {
    var b = bouton((e.mienne ? '✓ ' : '') + e.nom + ' (' + e.membres + (e.complete ? ', complète' : '') + ')', 'choix', function () {
      envoyerEquipe('choisir_equipe', { token: jeton, equipe_id: e.id });
    });
    b.disabled = e.complete && !e.mienne;
    return b;
  }

  function envoyerEquipe(action, champs) {
    if (equipe.envoi) return;
    equipe.envoi = true;
    figer(true);
    appeler('POST', 'live.php', action, champs, function (erreur) {
      equipe.envoi = false;
      if (erreur) {
        message(erreur.texte);
        figer(false);
        if (action === 'choisir_equipe') { equipe.vu = ''; chargerEquipes(); } // la dernière place vient d'être prise
        return;
      }
      message('');
      finirEquipes();
    });
  }

  // ── Démarrage ─────────────────────────────────────────────────────────────

  $('formCode').onsubmit = function () { verifierCode(); return false; };
  $('formNom').onsubmit = function () { rejoindre(); return false; };
  $('btnQuitter').onclick = function () { montrer('confirmation', true); };
  $('btnRester').onclick = function () { montrer('confirmation', false); };
  $('btnPartir').onclick = function () { quitter("Tu as quitté l'atelier.", true, true); };

  (function () {
    var m = location.search.match(/[?&]code=([^&]*)/);
    if (m) $('code').value = decodeURIComponent(m[1]).toUpperCase();
  })();
  message('');
  montrer('confirmation', false);
  etape('code');
  jeton = lireJeton();
  if (jeton) {
    message('Reprise de ta session…', true);
    suivreAtelier();
  }
})();
