/* ============================================================================
   suivi-participants.js — <cs-admin-suivi-participants> : l'onglet
   Participants de la console — les équipes (créer, redéfinir, répartir) et
   qui a rejoint (placer quelqu'un dans une équipe).

   La page lui passe la liste des participants à chaque tour
   (poserParticipants) ; il va chercher les équipes lui-même quand l'onglet
   est affiché (rafraichir). Rien n'est redessiné qui n'a pas changé : une
   liste d'équipe ouverte pour placer quelqu'un ne se referme pas sous le
   doigt. Les noms d'équipe en cours de saisie ne sont jamais réécrits par
   le sondage : ils ne se redessinent qu'à l'ouverture du formulaire.
   ============================================================================ */
import { api, texteErreur } from '../../socle/api.js';
import { Composant } from '../../socle/composant.js';
import { confirmer } from '../../composants/dialogue/dialogue.js';
import { html } from '../../socle/outils.js';
import { attendreMontage, couleurSure, evenementDe, heureArrivee } from './suivi-outils.js';

/**
 * Réponse de admin.php?action=equipes.
 * @typedef {{ id: number, nom: string, couleur: string, membres: number }} Equipe
 * @typedef {import('./suivi.js').Participant} Participant
 */

/** Les noms proposés quand on crée les équipes pour la première fois. */
const NOMS_PAR_DEFAUT = ['Équipe A', 'Équipe B'];

export class AdminSuiviParticipants extends Composant {
  static balise = 'cs-admin-suivi-participants';
  static styles = [new URL('./suivi-participants.css', import.meta.url)];

  /** @type {Participant[]} */
  #participants = [];
  /** @type {Equipe[]} */
  #equipes = [];
  /** Les équipes ont été chargées au moins une fois. */
  #equipesConnues = false;
  /** Le formulaire des noms d'équipe est ouvert (aucune équipe, ou « Redéfinir »). */
  #definition = false;
  /** Il l'est faute d'équipe (et non par « Redéfinir ») : des équipes créées
   *  ailleurs le referment. */
  #definitionInitiale = false;

  monter() {
    this.rendre(html`
      <div class="card">
        <div class="section-titre"><span>🏳️ Équipes</span><span class="redefinir"></span></div>
        <div class="equipes"><p class="cs-etat">Chargement…</p></div>
        <div class="definition" hidden>
          <div class="lignes-equipes"></div>
          <button type="button" class="btn-mini" data-action="plus-equipe">+ Ajouter une équipe</button>
          <div class="definition-valider">
            <button type="button" class="btn-p" data-action="creer-equipes">Créer les équipes</button>
            <button type="button" class="btn-s" data-action="garder-equipes" hidden>Annuler</button>
          </div>
          <div class="hint">Le mode de répartition (manuel, automatique, libre) se règle dans l'onglet Réglages.</div>
        </div>
      </div>
      <div class="card">
        <div class="section-titre">👥 Participants <span class="compteur nb"></span></div>
        <div class="participants"><p class="cs-etat">Chargement…</p></div>
      </div>`);
    this.ecouter('click', '[data-action="plus-equipe"]', () => this.#lignes([...this.#nomsSaisis(), '']));
    this.ecouter('click', '.lignes-equipes .sup', (b) => b.closest('.rep-row')?.remove());
    this.ecouter('click', '[data-action="creer-equipes"]', (b) => this.#creer(b));
    this.ecouter('click', '[data-action="redefinir"]', () => this.#redefinir());
    this.ecouter('click', '[data-action="garder-equipes"]', () => {
      this.#fermerDefinition();
      this.#dessiner();
    });
    this.ecouter('click', '[data-action="repartir"]', () => this.#repartir());
    this.ecouter('change', 'select[data-part]', (choix) => this.#placer(choix));
  }

  /**
   * La liste du dernier tour.
   * @param {Participant[]} participants
   */
  poserParticipants(participants) {
    this.apresMontage(() => {
      this.#participants = participants;
      this.#dessiner();
    });
  }

  async rafraichir() {
    await attendreMontage(this);
    const id = evenementDe(location.pathname);
    if (!id) return;
    /** @type {{ equipes?: Equipe[] }} */
    const d = await api.evenements.get('admin.php', { action: 'equipes', id });
    this.#equipes = d.equipes || [];
    if (!this.#equipesConnues && !this.#equipes.length) this.#ouvrirDefinition(NOMS_PAR_DEFAUT, true);
    if (this.#definition && this.#definitionInitiale && this.#equipes.length) this.#fermerDefinition();
    this.#equipesConnues = true;
    this.#dessiner();
  }

  /** @param {string} texte @param {boolean} [ok] */
  #avis(texte, ok = false) {
    this.emettre('avis', { texte, ok });
  }

  #dessiner() {
    if (this.#equipesConnues) {
      this.rendreSiChange(this.#definition ? html`` : this.gabaritEquipes(this.#equipes), this.trouver('.equipes'));
      this.rendreSiChange(this.#equipes.length > 0 && !this.#definition
        ? html`<button type="button" class="btn-mini" data-action="redefinir">Redéfinir</button>`
        : html``, this.trouver('.redefinir'));
    }
    this.rendreSiChange(html`(${this.#participants.length})`, this.trouver('.nb'));
    this.rendreSiChange(this.gabaritParticipants(this.#participants, this.#equipes), this.trouver('.participants'));
  }

  // ── Formulaire des noms d'équipe ──────────────────────────────────────────

  /**
   * @param {string[]} noms
   * @param {boolean} initiale  faute d'équipe (pas de retour en arrière possible)
   */
  #ouvrirDefinition(noms, initiale) {
    this.#definition = true;
    this.#definitionInitiale = initiale;
    this.trouver('.definition').hidden = false;
    this.trouver('[data-action="garder-equipes"]').hidden = initiale;
    this.#lignes(noms);
  }

  #fermerDefinition() {
    this.#definition = false;
    this.#definitionInitiale = false;
    this.trouver('.definition').hidden = true;
  }

  /** Redessine les lignes de noms, avec ces valeurs. @param {string[]} noms */
  #lignes(noms) {
    this.rendre(html`${noms.map((n) => html`
      <div class="rep-row">
        <input type="text" maxlength="80" value="${n}" placeholder="Nom de l'équipe" aria-label="Nom de l'équipe">
        <button type="button" class="btn-mini sup" aria-label="Retirer">✕</button>
      </div>`)}`, this.trouver('.lignes-equipes'));
  }

  /** Les noms tels qu'ils sont saisis, vides compris. @returns {string[]} */
  #nomsSaisis() {
    return [...this.trouver('.lignes-equipes').querySelectorAll('input')].map((c) => (c instanceof HTMLInputElement ? c.value : ''));
  }

  /** @param {HTMLElement} bouton */
  async #creer(bouton) {
    const id = evenementDe(location.pathname);
    if (!id || !(bouton instanceof HTMLButtonElement) || bouton.disabled) return;
    const noms = this.#nomsSaisis().map((n) => n.trim()).filter((n) => n !== '');
    bouton.disabled = true;
    try {
      const d = await api.evenements.postJson('admin.php', { id, noms }, { action: 'equipes_definir' });
      this.#fermerDefinition();
      this.#avis(d.equipes + ' équipes créées.', true);
    } catch (erreur) {
      console.error('<cs-admin-suivi-participants>', erreur);
      this.#avis(texteErreur(erreur, 'Création impossible.'));
    } finally {
      bouton.disabled = false;
    }
    this.emettre('modifie');
  }

  async #redefinir() {
    const ok = await confirmer({ titre: 'Redéfinir les équipes ?', texte: 'Les participants seront détachés de leur équipe actuelle. Leurs points sont conservés.', valider: 'Redéfinir', danger: true });
    if (!ok) return;
    this.#ouvrirDefinition(this.#equipes.length ? this.#equipes.map((e) => e.nom) : NOMS_PAR_DEFAUT, !this.#equipes.length);
    this.#dessiner();
  }

  async #repartir() {
    const id = evenementDe(location.pathname);
    if (!id) return;
    const ok = await confirmer({ titre: 'Répartir aléatoirement ?', texte: 'Tout le monde est rebrassé, y compris les participants déjà placés.', valider: 'Répartir' });
    if (!ok) return;
    try {
      const d = await api.evenements.post('admin.php', { id }, { action: 'repartir_auto' });
      this.#avis(d.repartis + ' participants répartis.', true);
    } catch (erreur) {
      console.error('<cs-admin-suivi-participants>', erreur);
      this.#avis(texteErreur(erreur, 'Répartition impossible.'));
    }
    this.emettre('modifie');
  }

  /** Répartition à la main : un choix dans la liste réaffecte aussitôt. @param {HTMLElement} choix */
  async #placer(choix) {
    if (!(choix instanceof HTMLSelectElement)) return;
    try {
      await api.evenements.post('admin.php', { participant_id: choix.dataset.part, equipe_id: choix.value }, { action: 'assigner_equipe' });
    } catch (erreur) {
      console.error('<cs-admin-suivi-participants>', erreur);
      this.#avis(texteErreur(erreur, 'Affectation impossible.'));
    }
    this.emettre('modifie');
  }

  // ── Gabarits ──────────────────────────────────────────────────────────────

  /** @param {Equipe[]} equipes */
  gabaritEquipes(equipes) {
    if (!equipes.length) return html``;
    return html`
      <ul class="liste">${equipes.map((e) => html`
        <li>${this.gabaritCouleur(e.couleur)}<span class="nom">${e.nom}</span><span class="eq">${e.membres} membre(s)</span></li>`)}</ul>
      <div class="repartir"><button type="button" class="btn-p" data-action="repartir">🎲 Répartir automatiquement</button></div>
      <div class="hint">La répartition automatique rebrasse <b>tout le monde</b>, y compris les participants déjà placés.</div>`;
  }

  /** @param {string} couleur */
  gabaritCouleur(couleur) {
    const sure = couleurSure(couleur);
    return html`<span class="rang"${sure && html` style="color: ${sure}"`} aria-hidden="true">■</span>`;
  }

  /**
   * @param {Participant[]} participants
   * @param {Equipe[]} equipes
   */
  gabaritParticipants(participants, equipes) {
    if (!participants.length) return html`<div class="empty-msg">Personne n'a encore rejoint.</div>`;
    return html`<ul class="liste">${participants.map((p) => html`
      <li>
        <span class="nom">${p.nom_affiche}</span>
        ${equipes.length > 0 && html`
          <select class="note-input choix-equipe" data-part="${p.id}" aria-label="Équipe de ${p.nom_affiche}">
            <option value="0">— sans équipe —</option>
            ${equipes.map((e) => html`<option value="${e.id}"${p.equipe_id === e.id && html` selected`}>${e.nom}</option>`)}
          </select>`}
        <span class="pts">${p.points} pts</span>
        <span class="eq">${heureArrivee(p.rejoint_at)}</span>
      </li>`)}</ul>`;
  }
}

AdminSuiviParticipants.definir();
