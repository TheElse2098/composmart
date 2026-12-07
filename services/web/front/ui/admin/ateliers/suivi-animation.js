/* ============================================================================
   suivi-animation.js — <cs-admin-suivi-animation> : l'onglet Animation de la
   console — où en est l'atelier, la slide en cours telle que la salle la voit
   (avec la correction, puisque c'est l'écran de l'animateur), les réponses
   reçues et leur notation, le déroulé, le parcours de l'événement.

   La page (<cs-admin-suivi>) lui donne l'événement à chaque tour
   (poserEvenement) et lui demande de se mettre à jour (rafraichir) quand
   l'onglet est affiché. Après une action, il prévient la page (« modifie »),
   qui refait un tour aussitôt ; un message passe par « avis ».

   La carte de la slide n'est redessinée que si elle change : la redessiner à
   chaque tour ferait repartir son animation de zéro, et rembobinerait une
   vidéo en cours. Les cartes qui portent un classement le suivent, mais ne
   se redessinent elles aussi que s'il a bougé.

   Suivant, Précédent et « Aller » ne partent qu'une fois à la fois : un
   double clic sur Suivant sautait une slide sous les yeux de la salle.

   Une note tapée mais pas encore envoyée survit aux tours de sondage : les
   réponses ne sont pas redessinées pendant la saisie, et ce qui est tapé est
   retenu jusqu'à l'envoi (ou jusqu'à la slide suivante).
   ============================================================================ */
import { api, texteErreur } from '../../socle/api.js';
import { Composant } from '../../socle/composant.js';
import { confirmer } from '../../composants/dialogue/dialogue.js';
import { html } from '../../socle/outils.js';
import { ajusterMedias, ouvrirFacade } from '../../composants/slide/media-slide.js';
import { rejouer, rendreSlide } from '../../composants/slide/rendu-slide.js';
import { ADRESSES } from './adresses.js';
import {
  attendreMontage, barresResultats, couleurSure, derouleOuvert, libelleParcours, montrerResultats, slideAvecClassement,
} from './suivi-outils.js';

/**
 * Réponse de animation.php?action=etat.
 * @typedef {object} EtatAnimation
 * @property {{ id: number, theme: string }} evenement
 * @property {{ id: number, type: string, titre: string | null, points: number, contenu: any, aleatoire?: boolean } | null} slide
 * @property {number} index    -1 tant que l'atelier n'a pas commencé
 * @property {number} total
 * @property {number} nb_reponses
 * @property {number} nb_participants
 * @property {{ id: number, type: string, titre: string | null }[]} sommaire
 *
 * @typedef {import('./suivi-outils.js').Resultats} Resultats
 * @typedef {Record<string, { nom: string, icone?: string }>} Registre
 * @typedef {{ id: number, nom: string, couleur: string, membres: number }} Equipe
 * @typedef {{ id: number, nom: string, nb_slides: number }} ParcoursDispo
 */

export class AdminSuiviAnimation extends Composant {
  static balise = 'cs-admin-suivi-animation';
  static styles = [new URL('./suivi-animation.css', import.meta.url)];

  /** @type {import('./suivi.js').EvenementSuivi | null} */
  #evenement = null;
  /** @type {Registre | null} */
  #registre = null;
  /** Le dernier état reçu. @type {EtatAnimation | null} */
  #etat = null;
  /** Signature de la carte affichée ; vide : à redessiner. */
  #signature = '';
  /** Suivant, Précédent ou « Aller » est en route. */
  #enRoute = false;
  /** Les parcours de la bibliothèque, chargés une fois. @type {ParcoursDispo[] | null} */
  #parcours = null;
  #parcoursDemandes = false;
  /** Les notes tapées mais pas encore envoyées (« p:12 », « eq:3 »), pour la
   *  slide `#slideNotee` seulement. @type {Map<string, string>} */
  #notes = new Map();
  /** @type {number | null} */
  #slideNotee = null;

  monter() {
    this.rendre(this.gabarit());
    this.ecouter('click', '[data-action="projection"]', () => this.emettre('projection'));
    this.ecouter('click', '.video-facade-btn', (bouton) => ouvrirFacade(bouton));
    this.ecouter('click', '[data-rejouer]', (bouton) => rejouer(bouton));
    this.ecouter('click', '[data-nav]', (bouton) => this.#naviguer(bouton.dataset.nav || ''));
    this.ecouter('click', '[data-aller]', (bouton) => this.#naviguer('aller_a', Number(bouton.dataset.aller)));
    this.ecouter('click', '[data-action="affecter"]', () => this.#affecter());
    this.ecouter('click', '[data-action="enchainer"]', () => this.#enchainer());
    this.ecouter('input', '.note-input', (champ) => {
      if (champ instanceof HTMLInputElement) this.#notes.set(cleNote(champ), champ.value);
    });
    this.ecouter('click', '[data-noter]', (b) => this.#noter('p:' + b.dataset.noter));
    this.ecouter('click', '[data-noter-eq]', (b) => this.#noter('eq:' + b.dataset.noterEq));
  }

  /**
   * L'événement, à chaque tour : décide des zones à montrer.
   * @param {import('./suivi.js').EvenementSuivi} evt
   */
  poserEvenement(evt) {
    this.#evenement = evt;
    this.apresMontage(() => {
      const avecSlides = evt.nb_slides > 0;
      const ouvert = derouleOuvert(evt);
      this.trouver('.anim-sans-parcours').hidden = avecSlides;
      this.trouver('.anim-console').hidden = !avecSlides;
      this.trouver('.anim-deroule').hidden = !(avecSlides && ouvert);
      this.rendreSiChange(html`${evt.nb_slides} slide(s) dans cet événement.`, this.trouver('.anim-deroule-source'));
      this.trouver('.anim-lien-deroule').setAttribute('href', ADRESSES.deroule(evt.id));
      // La liste des parcours ne sert qu'à affecter ou enchaîner : une fois.
      if (!this.#parcoursDemandes && (!avecSlides || ouvert)) {
        this.#parcoursDemandes = true;
        this.#chargerParcours();
      }
    });
  }

  /** Met l'onglet à jour. Une erreur remonte à la page, qui la signale. */
  async rafraichir() {
    await attendreMontage(this);
    const evt = this.#evenement;
    if (!evt || evt.nb_slides <= 0) return;
    if (!this.#registre) {
      // Les noms et icônes des types, pour le déroulé. Sans eux, le type brut.
      try {
        const d = await api.evenements.get('parcours.php', { action: 'types' });
        this.#registre = d.types || {};
      } catch (erreur) {
        console.error('<cs-admin-suivi-animation>', erreur);
      }
    }
    /** @type {EtatAnimation} */
    const d = await api.evenements.get('animation.php', { action: 'etat', id: evt.id });
    this.#etat = d;
    this.#dessinerBarre(d);
    this.#dessinerActions();
    await this.#dessinerCarte(d);
    this.rendreSiChange(this.gabaritSommaire(d, this.#registre || {}), this.trouver('.sommaire'));
    const zone = this.trouver('.anim-resultats');
    if (d.slide && montrerResultats(d.slide, d.nb_reponses)) {
      // Changement de slide : les notes en cours ne concernent plus rien.
      if (this.#slideNotee !== d.slide.id) {
        this.#slideNotee = d.slide.id;
        this.#notes.clear();
      }
      /** @type {Resultats} */
      const r = await api.evenements.get('animation.php', { action: 'resultats', slide_id: d.slide.id });
      /** @type {Equipe[]} */
      let equipes = [];
      if (r.type === 'defi') {
        // Un défi se note souvent par équipe : la même note à tous ses membres.
        const e = await api.evenements.get('admin.php', { action: 'equipes', id: evt.id });
        equipes = e.equipes || [];
      }
      zone.hidden = false;
      this.rendreSiChange(this.gabaritResultats(r, equipes), this.trouver('.resultats'));
    } else {
      zone.hidden = true;
    }
  }

  /** @param {string} texte @param {boolean} [ok] */
  #avis(texte, ok = false) {
    this.emettre('avis', { texte, ok });
  }

  // ── Actions ───────────────────────────────────────────────────────────────

  /**
   * @param {string} action  suivant, precedent ou aller_a
   * @param {number} [slideId]
   */
  async #naviguer(action, slideId) {
    const evt = this.#evenement;
    if (!evt || this.#enRoute || !['suivant', 'precedent', 'aller_a'].includes(action)) return;
    this.#enRoute = true;
    this.#dessinerActions();
    try {
      await api.evenements.post('animation.php', { id: evt.id, slide_id: slideId ?? null }, { action });
    } catch (erreur) {
      console.error('<cs-admin-suivi-animation>', erreur);
      this.#avis(texteErreur(erreur, 'Impossible.'));
    } finally {
      this.#enRoute = false;
      this.#dessinerActions();
    }
    this.emettre('modifie');
  }

  async #chargerParcours() {
    /** @type {ParcoursDispo[]} */
    let liste;
    try {
      const d = await api.evenements.get('parcours.php', { action: 'liste' });
      liste = d.parcours || [];
    } catch (erreur) {
      console.error('<cs-admin-suivi-animation>', erreur);
      this.#parcours = null;
      this.#parcoursDemandes = false; // nouvel essai au tour suivant
      this.#avis(texteErreur(erreur, 'La bibliothèque de parcours n’a pas pu être chargée.'));
      return;
    }
    this.#parcours = liste;
    const options = this.gabaritChoixParcours(liste);
    this.rendre(options, this.trouver('.choix-parcours'));
    this.rendre(options, this.trouver('.choix-suite'));
  }

  /** Le parcours choisi dans une liste, ou null. @param {string} selecteur */
  #parcoursChoisi(selecteur) {
    const choix = this.trouver(selecteur, HTMLSelectElement);
    return (this.#parcours || []).find((p) => String(p.id) === choix.value) || null;
  }

  /** Les slides d'un parcours sont copiées dans l'événement. */
  async #affecter() {
    const evt = this.#evenement;
    const p = this.#parcoursChoisi('.choix-parcours');
    if (!evt) return;
    if (!p) { this.#avis('Crée d’abord un parcours dans la bibliothèque.'); return; }
    try {
      const d = await api.evenements.post('admin.php', { id: evt.id, parcours_id: p.id }, { action: 'affecter_parcours' });
      this.#avis(d.slides + ' slides copiées.', true);
    } catch (erreur) {
      console.error('<cs-admin-suivi-animation>', erreur);
      this.#avis(texteErreur(erreur, 'Affectation impossible.'));
    }
    this.emettre('modifie');
  }

  /** Les slides d'un parcours de plus, recopiées à la fin du déroulé. */
  async #enchainer() {
    const evt = this.#evenement;
    const p = this.#parcoursChoisi('.choix-suite');
    if (!evt) return;
    if (!p) { this.#avis('Crée d’abord un parcours dans la bibliothèque.'); return; }
    const ok = await confirmer({
      titre: 'Ajouter ce parcours à la suite ?',
      texte: 'Les slides de « ' + libelleParcours(p) + ' » seront recopiées à la fin du déroulé de cet événement.',
      valider: 'Ajouter',
    });
    if (!ok) return;
    try {
      const d = await api.evenements.post('admin.php', { id: evt.id, parcours_id: p.id }, { action: 'ajouter_parcours' });
      this.#avis(d.slides + ' slides ajoutées à la suite.', true);
      this.#signature = ''; // le total change : la carte aussi (sa position)
    } catch (erreur) {
      console.error('<cs-admin-suivi-animation>', erreur);
      this.#avis(texteErreur(erreur, 'Ajout impossible.'));
    }
    this.emettre('modifie');
  }

  /**
   * Envoie une note : un participant (« p:12 ») ou une équipe (« eq:3 »).
   * @param {string} cle
   */
  async #noter(cle) {
    const slide = this.#slideNotee;
    const champ = this.querySelector(cle.startsWith('p:') ? '[data-p="' + cle.slice(2) + '"]' : '[data-eq="' + cle.slice(3) + '"]');
    if (!slide || !(champ instanceof HTMLInputElement)) return;
    const equipe = cle.startsWith('eq:');
    try {
      const d = equipe
        ? await api.evenements.post('animation.php', { slide_id: slide, equipe_id: cle.slice(3), points: champ.value }, { action: 'noter_equipe' })
        : await api.evenements.post('animation.php', { slide_id: slide, participant_id: cle.slice(2), points: champ.value }, { action: 'noter' });
      // Note partie : elle fait désormais foi côté serveur, on cesse de la
      // retenir ici pour ne pas figer un ancien chiffre.
      this.#notes.delete(cle);
      this.#avis(equipe ? d.notes + ' participant(s) noté(s).' : 'Noté.', true);
    } catch (erreur) {
      console.error('<cs-admin-suivi-animation>', erreur);
      this.#avis(texteErreur(erreur, 'Notation impossible.'));
    }
    this.emettre('modifie');
  }

  // ── Dessin ────────────────────────────────────────────────────────────────

  /** @param {EtatAnimation} d */
  #dessinerBarre(d) {
    const position = d.index >= 0 ? d.index + 1 : 0;
    const pct = d.total ? position / d.total * 100 : 0;
    this.rendreSiChange(html`
      <span class="console-pos">${position} / ${d.total}</span>
      <div class="progress"><div style="width: ${pct}%"></div></div>
      <span class="repondu">${d.nb_reponses} / ${d.nb_participants} ont répondu</span>`, this.trouver('.console-barre'));
  }

  #dessinerActions() {
    const d = this.#etat;
    if (!d) return;
    const bloque = this.#enRoute;
    this.rendreSiChange(html`
      <button type="button" class="btn-s" data-nav="precedent"${(bloque || d.index <= 0) && html` disabled`}>← Précédent</button>
      <button type="button" class="btn-p" data-nav="suivant"${(bloque || d.total === 0 || d.index >= d.total - 1) && html` disabled`}>${d.index < 0 ? '▶ Démarrer' : 'Suivant →'}</button>
      <button type="button" class="btn-s" data-action="projection">🖥️ Projection</button>`, this.trouver('.console-actions'));
  }

  /** @param {EtatAnimation} d */
  async #dessinerCarte(d) {
    const zone = this.trouver('.apercu');
    if (!d.slide) {
      this.#signature = '';
      this.rendreSiChange(html`
        <div class="apercu-type">En attente</div>
        <div class="apercu-titre">Le parcours n'a pas encore démarré</div>
        <div class="hint">Les participants voient la salle d'attente. Clique sur « Démarrer ».</div>`, zone);
      return;
    }
    const theme = (d.evenement && d.evenement.theme) || 'foret';
    if (slideAvecClassement(d.slide)) {
      // Données vivantes : la carte suit le classement, mais ne se redessine
      // que s'il a changé.
      this.#signature = '';
      let classement = null;
      try {
        const c = await api.evenements.get('animation.php', { action: 'classement', id: d.evenement.id });
        classement = { joueurs: c.joueurs || [], equipes: c.equipes || [] };
      } catch (erreur) {
        console.error('<cs-admin-suivi-animation>', erreur);
      }
      if (this.rendreSiChange(this.gabaritCarte(d, theme, classement), zone)) ajusterMedias(zone);
      return;
    }
    // Le thème entre dans la signature : quelques écarts entre chartes sont
    // figés au rendu (le nombre de pétales de l'encouragement, par exemple).
    const signature = [d.slide.id, d.index, d.total, theme].join('|');
    if (signature === this.#signature) return;
    this.#signature = signature;
    this.rendre(this.gabaritCarte(d, theme, null), zone);
    // Le cadre d'un média prend ses vraies proportions une fois dans la page.
    ajusterMedias(zone);
  }

  // ── Gabarits ──────────────────────────────────────────────────────────────

  gabarit() {
    return html`
      <div class="card anim-sans-parcours" hidden>
        <div class="section-titre">🎬 Aucun parcours affecté</div>
        <div class="field"><label for="anim-parcours">Choisir un parcours</label>
          <select id="anim-parcours" class="choix-parcours"><option value="">Chargement…</option></select></div>
        <button type="button" class="btn-p" data-action="affecter">Affecter à cet événement</button>
        <div class="hint">Les slides du parcours sont copiées dans l'événement : tu peux ensuite les adapter pour ce client sans toucher au modèle.</div>
      </div>

      <!-- Déroulé propre à cet événement : seulement tant que l'atelier n'a
           pas démarré. -->
      <div class="card anim-deroule" hidden>
        <div class="section-titre">🧩 Déroulé de cet événement</div>
        <div class="hint anim-deroule-source"></div>
        <a class="btn-p anim-lien-deroule" href="#">✏️ Éditer le déroulé</a>
        <div class="field anim-suite"><label for="anim-suite">Enchaîner un parcours de plus</label>
          <select id="anim-suite" class="choix-suite"><option value="">Chargement…</option></select></div>
        <button type="button" class="btn-mini" data-action="enchainer">+ Ajouter à la suite</button>
        <div class="hint">Ses slides sont recopiées à la fin du déroulé. Elles deviennent indépendantes du modèle : les modifier ici ne touche pas au parcours de la bibliothèque.</div>
      </div>

      <div class="anim-console" hidden>
        <!-- Sur grand écran : la slide à gauche, ses réponses à droite. -->
        <div class="console-grille">
          <div class="card">
            <div class="console-barre"></div>
            <div class="apercu"></div>
            <div class="console-actions"></div>
          </div>
          <div class="console-cote">
            <div class="card anim-resultats" hidden>
              <div class="section-titre">📊 Réponses reçues</div>
              <div class="resultats"></div>
            </div>
            <div class="card anim-sommaire">
              <div class="section-titre">🧭 Aller à une slide</div>
              <div class="sommaire"></div>
            </div>
          </div>
        </div>
      </div>`;
  }

  /** @param {ParcoursDispo[]} liste */
  gabaritChoixParcours(liste) {
    if (!liste.length) return html`<option value="">Aucun parcours — crée-en un d'abord</option>`;
    return html`${liste.map((p) => html`<option value="${p.id}">${libelleParcours(p)}</option>`)}`;
  }

  /**
   * @param {EtatAnimation} d
   * @param {string} theme
   * @param {any} classement
   */
  gabaritCarte(d, theme, classement) {
    return html`
      ${rendreSlide(d.slide, { fixe: true, correction: true, position: { index: d.index, total: d.total }, classement, papier: theme === 'papier' })}
      ${d.slide && d.slide.aleatoire && html`<div class="hint">🎲 Anecdote tirée au sort : <b>chaque participant voit la sienne</b>. Celle affichée ici n'est qu'un exemple.</div>`}`;
  }

  /**
   * @param {EtatAnimation} d
   * @param {Registre} registre
   */
  gabaritSommaire(d, registre) {
    return html`<ul class="liste">${(d.sommaire || []).map((s, i) => {
      const type = registre[s.type];
      const nom = type ? type.nom : s.type;
      return html`
        <li${d.slide && s.id === d.slide.id && html` class="courante" aria-current="step"`}>
          <span class="rang">${i + 1}</span>
          <span class="ic" title="${nom}" aria-hidden="true">${(type && type.icone) || '📄'}</span>
          <span class="nom">${s.titre || nom}</span>
          <button type="button" class="btn-mini" data-aller="${s.id}">Aller</button>
        </li>`;
    })}</ul>`;
  }

  /**
   * @param {Resultats} d
   * @param {Equipe[]} equipes
   */
  gabaritResultats(d, equipes) {
    const barres = barresResultats(d);
    if (barres) {
      const n = barres.repondants;
      return html`
        <div class="res-total">${n} répondant${n > 1 && 's'}${barres.multi && ' · plusieurs choix possibles'}</div>
        ${barres.barres.map((b) => html`
          <div class="res-opt${b.juste && ' juste'}${b.tete && ' tete'}" style="--pct: ${b.pct}%">
            <span>${b.libelle}</span>
            <span class="res-nb">${b.pct} % <small>(${b.nb})</small></span>
          </div>`)}`;
    }
    const reponses = d.reponses || [];
    if (d.type === 'question_ouverte' || d.type === 'defi') {
      /** Une note tapée mais pas encore envoyée l'emporte sur celle du serveur. */
      const note = (/** @type {string} */ cle, /** @type {number} */ defaut) => (this.#notes.has(cle) ? this.#notes.get(cle) : String(defaut));
      return html`
        ${d.type === 'defi' && equipes.length > 0 && html`
          <div class="hint notation-titre">Noter une équipe entière :</div>
          <ul class="liste">${equipes.map((e) => {
            const couleur = couleurSure(e.couleur);
            return html`
              <li>
                <span class="rang"${couleur && html` style="color: ${couleur}"`} aria-hidden="true">■</span>
                <span class="nom">${e.nom}</span>
                <input class="note-input" type="number" min="0" max="${d.points}" value="${note('eq:' + e.id, d.points)}" data-eq="${e.id}" aria-label="Note de l’équipe ${e.nom}">
                <button type="button" class="btn-mini" data-noter-eq="${e.id}">Noter l'équipe</button>
              </li>`;
          })}</ul>`}
        <div class="hint notation-titre">Noter individuellement :</div>
        <ul class="liste">${reponses.map((r) => html`
          <li>
            <span class="nom">${r.nom}${r.reponse && html` — <i>${String(r.reponse)}</i>`}</span>
            <input class="note-input" type="number" min="0" max="${d.points}" value="${note('p:' + r.participant_id, r.points)}" data-p="${r.participant_id}" aria-label="Note de ${r.nom}">
            <button type="button" class="btn-mini" data-noter="${r.participant_id}">Noter</button>
          </li>`)}</ul>`;
    }
    if (!reponses.length) return html`<div class="hint">Aucune réponse pour l'instant.</div>`;
    return html`<ul class="liste">${reponses.map((r) => html`<li><span class="nom">${r.nom}</span><span class="pts">${r.points}</span></li>`)}</ul>`;
  }
}

/**
 * La clé d'une note dans le formulaire : « p:12 » (participant) ou « eq:3 ».
 * @param {HTMLInputElement} champ
 */
function cleNote(champ) {
  return champ.dataset.p ? 'p:' + champ.dataset.p : 'eq:' + champ.dataset.eq;
}

AdminSuiviAnimation.definir();
