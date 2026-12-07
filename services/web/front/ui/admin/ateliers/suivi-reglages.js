/* ============================================================================
   suivi-reglages.js — <cs-admin-suivi-reglages> : l'onglet Réglages de la
   console — progression (en commun ou individuelle), équipes et leurs
   plafonds, thème des slides et tags d'illustrations.

   La page lui passe l'événement à chaque tour (poserEvenement). Le
   formulaire n'est rempli avec les valeurs du serveur que lorsqu'on n'est
   pas en train de le modifier : la page ne demande l'écrasement que si
   l'onglet est caché, et après un enregistrement.
   ============================================================================ */
import { api, texteErreur } from '../../socle/api.js';
import { Composant } from '../../socle/composant.js';
import { ChoixTags } from '../../composants/choix-tags/choix-tags.js';
import { html } from '../../socle/outils.js';
import { ADRESSES } from './adresses.js';
import { AIDES_EQUIPES, AIDES_MODE, attendreMontage, tagsDe } from './suivi-outils.js';

/** @typedef {import('./suivi.js').EvenementSuivi} EvenementSuivi */

export class AdminSuiviReglages extends Composant {
  static balise = 'cs-admin-suivi-reglages';
  static styles = [new URL('./suivi-reglages.css', import.meta.url)];

  /** @type {EvenementSuivi | null} */
  #evenement = null;
  /** Le formulaire a été rempli au moins une fois. */
  #rempli = false;
  /** Le vocabulaire des tags d'images, chargé une fois. @type {{ tag: string, n: number }[] | null} */
  #tags = null;
  #tagsDemandes = false;

  monter() {
    this.rendre(this.gabarit());
    this.trouver('cs-choix-tags', ChoixTags).configurer({ creation: false, tout: true, messageVide: 'La banque d’images est vide.' });
    this.ecouter('change', '[name="mode_parcours"]', () => this.#aides());
    this.ecouter('change', '[name="mode_equipes"]', () => this.#aides());
    this.ecouter('change', '[name="theme_slides"]', () => this.#aides());
    this.ecouter('tags', 'cs-choix-tags', () => this.#aides());
    this.ecouter('click', '[data-action="enregistrer"]', (b) => this.#enregistrer(b));
  }

  /**
   * L'événement du dernier tour.
   * @param {EvenementSuivi} evt
   * @param {boolean} ecraser  remplir le formulaire avec ses valeurs
   */
  poserEvenement(evt, ecraser) {
    this.#evenement = evt;
    this.apresMontage(() => {
      this.rendreSiChange(evt.parcours_nom
        ? html`Parcours affecté : ${evt.parcours_nom} (${evt.nb_slides} slides).`
        : html`Aucun parcours affecté pour le moment.`, this.trouver('.reglages-parcours'));
      if (ecraser || !this.#rempli) this.#remplir(evt);
    });
  }

  /** Rien à demander au serveur : l'événement arrive à chaque tour. */
  async rafraichir() {
    await attendreMontage(this);
  }

  /** @param {EvenementSuivi} evt */
  #remplir(evt) {
    this.#rempli = true;
    this.#choix('mode_parcours').value = evt.mode_parcours || 'commun';
    this.#choix('mode_equipes').value = evt.mode_equipes || 'aucun';
    this.#choix('theme_slides').value = evt.theme_slides || 'foret';
    this.#nombre('equipes_max').value = String(evt.equipes_max || 0);
    this.#nombre('equipe_taille_max').value = String(evt.equipe_taille_max || 0);
    this.trouver('cs-choix-tags', ChoixTags).definir(tagsDe(evt.image_tags));
    this.#aides();
  }

  /** @param {string} nom */
  #choix(nom) {
    return this.trouver('[name="' + nom + '"]', HTMLSelectElement);
  }

  /** @param {string} nom */
  #nombre(nom) {
    return this.trouver('[name="' + nom + '"]', HTMLInputElement);
  }

  /** Les indications et les blocs qui dépendent des choix. */
  #aides() {
    const mode = this.#choix('mode_parcours').value;
    this.trouver('.aide-mode').textContent = AIDES_MODE[/** @type {keyof typeof AIDES_MODE} */ (mode)] || '';
    const equipes = this.#choix('mode_equipes').value;
    this.trouver('.aide-equipes').textContent = AIDES_EQUIPES[/** @type {keyof typeof AIDES_EQUIPES} */ (equipes)] || '';
    // Les plafonds n'ont de sens qu'en mode autonome : les montrer ailleurs
    // ferait croire qu'ils s'appliquent aux équipes définies à la main.
    this.trouver('.plafonds').hidden = equipes !== 'autonome';
    // Les illustrations sont propres au thème simpliste : c'est le seul où le
    // serveur pose une image. Ailleurs, le bloc promettrait un effet absent.
    const simpliste = this.#choix('theme_slides').value === 'simpliste';
    this.trouver('.bloc-images').hidden = !simpliste;
    if (simpliste && !this.#tagsDemandes) {
      this.#tagsDemandes = true;
      this.#chargerTags();
    }
    this.#aideImages();
  }

  #aideImages() {
    const zone = this.trouver('.aide-images');
    if (this.#tags === null) {
      this.rendreSiChange(html`Chargement des tags…`, zone);
      return;
    }
    if (!this.#tags.length) {
      this.rendreSiChange(html`La banque d'images est vide. <a href="${ADRESSES.images}">Ajoute des images</a> et donne-leur des tags pour pouvoir en choisir ici.`, zone);
      return;
    }
    this.rendreSiChange(this.trouver('cs-choix-tags', ChoixTags).valeur().length
      ? html`Les slides piocheront au hasard parmi les images portant AU MOINS UN de ces tags — la même image pour toute la salle.`
      : html`Aucun tag coché : les slides resteront sans illustration.`, zone);
  }

  async #chargerTags() {
    /** @type {{ tag: string, n: number }[]} */
    let tags = [];
    try {
      const d = await api.evenements.get('images.php', { action: 'tags' });
      tags = d.tags || [];
    } catch (erreur) {
      console.error('<cs-admin-suivi-reglages>', erreur);
      this.#tagsDemandes = false;
      this.emettre('avis', { texte: texteErreur(erreur, 'Les tags d’images n’ont pas pu être chargés.') });
    }
    this.#tags = tags;
    const choix = this.trouver('cs-choix-tags', ChoixTags);
    // La sélection d'abord, le vocabulaire ensuite : redonner la sélection
    // après coup ne perd pas ce qui était coché.
    const coches = choix.valeur();
    choix.disponibles(tags);
    choix.definir(coches);
    this.#aideImages();
  }

  /** @param {HTMLElement} bouton */
  async #enregistrer(bouton) {
    const evt = this.#evenement;
    if (!evt || !(bouton instanceof HTMLButtonElement) || bouton.disabled) return;
    bouton.disabled = true;
    try {
      await api.evenements.post('admin.php', {
        id: evt.id,
        mode_parcours: this.#choix('mode_parcours').value,
        mode_equipes: this.#choix('mode_equipes').value,
        equipes_max: this.#nombre('equipes_max').value || 0,
        equipe_taille_max: this.#nombre('equipe_taille_max').value || 0,
        theme_slides: this.#choix('theme_slides').value,
        image_tags: this.trouver('cs-choix-tags', ChoixTags).valeur().join(','),
      }, { action: 'reglages' });
      this.#rempli = false; // les valeurs du serveur font foi au tour suivant
      this.emettre('avis', { texte: 'Réglages enregistrés.', ok: true });
    } catch (erreur) {
      console.error('<cs-admin-suivi-reglages>', erreur);
      this.emettre('avis', { texte: texteErreur(erreur, 'Erreur.') });
    } finally {
      bouton.disabled = false;
    }
    this.emettre('modifie');
  }

  gabarit() {
    return html`
      <div class="card">
        <div class="section-titre">⚙️ Déroulé</div>
        <div class="field"><label for="reg-mode">Progression</label>
          <select id="reg-mode" name="mode_parcours">
            <option value="commun">En commun — l'animateur fait avancer</option>
            <option value="individuel">Individuel — chacun à son rythme</option>
          </select>
          <div class="hint aide-mode"></div></div>
        <div class="field"><label for="reg-equipes">Équipes</label>
          <select id="reg-equipes" name="mode_equipes">
            <option value="aucun">Pas d'équipes</option>
            <option value="manuel">Réparties par l'animateur</option>
            <option value="auto">Réparties automatiquement</option>
            <option value="libre">Les participants choisissent dans ma liste</option>
            <option value="autonome">Les participants créent leurs équipes</option>
          </select>
          <div class="hint aide-equipes"></div></div>
        <!-- Plafonds du mode autonome : sans eux, on finit avec trente équipes
             d'une personne, ou tout le monde dans la première créée. -->
        <div class="plafonds" hidden>
          <div class="field"><label for="reg-equipes-max">Nombre maximum d'équipes</label>
            <input type="number" id="reg-equipes-max" name="equipes_max" min="0" max="200" step="1" placeholder="0">
            <div class="hint">0 = sans limite. Au-delà, il ne reste qu'à rejoindre une équipe existante.</div></div>
          <div class="field"><label for="reg-taille-max">Membres maximum par équipe</label>
            <input type="number" id="reg-taille-max" name="equipe_taille_max" min="0" max="200" step="1" placeholder="0">
            <div class="hint">0 = sans limite. Une équipe pleine apparaît grisée et marquée « complète ».</div></div>
        </div>
        <div class="field"><label for="reg-theme">Thème visuel des slides</label>
          <select id="reg-theme" name="theme_slides">
            <option value="foret">🌿 Forêt — cartes claires sur fond feuillage</option>
            <option value="papier">📜 Papier — fond crème, cadres épais, accent terracotta</option>
            <option value="simpliste">◻️ Simpliste — cadre vert Composmart, carte blanche, sans ornement</option>
          </select></div>
        <!-- Illustrations : propres au thème simpliste, d'où un bloc qui
             n'apparaît que pour lui. Le (+) est retiré : on choisit parmi les
             tags qui existent, en inventer un ne désignerait aucune image. -->
        <div class="field bloc-images" hidden><span class="field-titre">Illustrations — tags d'images</span>
          <cs-choix-tags></cs-choix-tags>
          <div class="hint aide-images"></div></div>
        <button type="button" class="btn-p" data-action="enregistrer">Enregistrer</button>
        <div class="hint reglages-parcours"></div>
      </div>`;
  }
}

AdminSuiviReglages.definir();
