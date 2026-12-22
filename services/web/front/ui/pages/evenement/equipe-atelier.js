/* ============================================================================
   equipe-atelier.js — <cs-equipe-atelier> : le choix de l'équipe par un
   participant.

     « libre »     l'animateur a fixé la liste, on y choisit sa place
     « autonome »  les participants créent leurs équipes, puis se retrouvent
                   en cherchant celle de leurs collègues

   Trois vues : accueil (créer ou rejoindre), création, liste. La page appelle
   rafraichir() à chaque sondage : la liste et les effectifs suivent la salle,
   mais rien n'est redessiné pendant qu'on tape un nom ou une recherche.

   Évènements : « termine » (équipe choisie, ou retour au parcours) et
   « avis » (un message d'erreur à montrer).
   ============================================================================ */
import { api, texteErreur } from '../../socle/api.js';
import { Composant } from '../../socle/composant.js';
import { couleurSure, html } from '../../socle/outils.js';
import { filtrerEquipes } from './evenement-outils.js';

/**
 * @typedef {{ id: number, nom: string, couleur: string, membres: number, complete: boolean, mienne: boolean }} EquipeDispo
 * @typedef {{ equipes: EquipeDispo[], mode: string, peut_creer: boolean, equipes_max: number }} ListeEquipes
 */

/** Au-delà, la liste ne se lit plus d'un coup d'œil : un champ de recherche. */
const LISTE_LONGUE = 6;

export class EquipeAtelier extends Composant {
  static balise = 'cs-equipe-atelier';
  static styles = [new URL('./equipe-atelier.css', import.meta.url)];

  #jeton = '';
  /** Il a déjà une équipe : il peut revenir au parcours sans rien changer. */
  #retour = false;
  /** @type {'accueil' | 'creer' | 'liste'} */
  #vue = 'liste';
  #autonome = false;
  /** @type {ListeEquipes | null} */
  #liste = null;
  /** Un choix ou une création est en route. */
  #envoi = false;

  monter() {
    this.rendre(html`
      <div class="eq-tete"><div class="eq-emoji" aria-hidden="true">👥</div><div class="eq-titre"></div></div>
      <div class="eq-recherche" hidden><input type="text" name="recherche" placeholder="Chercher une équipe" aria-label="Chercher une équipe" autocomplete="off"></div>
      <div class="eq-corps"></div>`);
    this.ecouter('input', '[name="recherche"]', () => this.#dessiner());
    this.ecouter('click', '[data-vue]', (b) => this.#aller(/** @type {'accueil' | 'creer' | 'liste'} */ (b.dataset.vue)));
    this.ecouter('click', '[data-action="fermer"]', () => this.emettre('termine'));
    this.ecouter('click', '[data-equipe]', (b) => this.#choisir(Number(b.dataset.equipe)));
    this.ecouter('submit', 'form', (_f, e) => { e.preventDefault(); this.#creer(); });
  }

  /** @param {{ jeton: string, autonome: boolean, retour: boolean }} reglage */
  ouvrir({ jeton, autonome, retour }) {
    this.apresMontage(() => {
      this.#jeton = jeton;
      this.#autonome = autonome;
      this.#retour = retour;
      this.#liste = null;
      this.#envoi = false;
      this.trouver('.eq-titre').textContent = autonome ? 'Ton équipe' : 'Choisis ton équipe';
      this.#aller(autonome ? 'accueil' : 'liste');
      this.rafraichir();
    });
  }

  /** La liste telle qu'elle est maintenant. Une coupure laisse la précédente. */
  async rafraichir() {
    if (!this.#jeton || this.#vue === 'creer' || this.#envoi) return;
    try {
      this.#liste = await api.evenements.get('live.php', { action: 'equipes', token: this.#jeton });
    } catch (erreur) {
      console.error('<cs-equipe-atelier>', erreur);
      if (!this.#liste) this.rendre(html`<p class="eq-txt">Connexion perdue. Nouvel essai dans un instant…</p>`, this.trouver('.eq-corps'));
      return;
    }
    this.#dessiner();
  }

  /** @param {'accueil' | 'creer' | 'liste'} vue */
  #aller(vue) {
    this.#vue = vue;
    this.trouver('[name="recherche"]', HTMLInputElement).value = '';
    this.#dessiner();
    if (vue === 'creer') this.trouver('[name="nom"]', HTMLInputElement).focus();
  }

  #dessiner() {
    const corps = this.trouver('.eq-corps');
    const recherche = this.trouver('[name="recherche"]', HTMLInputElement).value;
    const l = this.#liste;
    this.trouver('.eq-recherche').hidden = this.#vue !== 'liste' || !l || (l.equipes.length <= LISTE_LONGUE && !recherche);
    if (this.#vue === 'creer') this.rendreSiChange(this.gabaritCreer(), corps);
    else if (!l) this.rendreSiChange(html`<p class="eq-txt">Chargement…</p>`, corps);
    else if (this.#vue === 'accueil') this.rendreSiChange(this.gabaritAccueil(l), corps);
    else this.rendreSiChange(this.gabaritListe(l, recherche), corps);
  }

  /** @param {number} id */
  async #choisir(id) {
    if (this.#envoi) return;
    this.#envoi = true;
    this.#dessiner();
    try {
      await api.evenements.post('live.php', { token: this.#jeton, equipe_id: id }, { action: 'choisir_equipe' });
    } catch (erreur) {
      // « Complète » notamment : quelqu'un a pu prendre la dernière place
      // entre l'affichage et le doigt. On relit la liste.
      console.error('<cs-equipe-atelier>', erreur);
      this.emettre('avis', texteErreur(erreur, 'Choix impossible.'));
      this.#envoi = false;
      this.#dessiner();
      this.rafraichir();
      return;
    }
    this.#envoi = false;
    this.emettre('termine');
  }

  async #creer() {
    if (this.#envoi) return;
    const champ = this.trouver('[name="nom"]', HTMLInputElement);
    const nom = champ.value.trim();
    if (!nom) {
      this.emettre('avis', 'Donne un nom à ton équipe.');
      champ.focus();
      return;
    }
    this.#envoi = true;
    const bouton = this.trouver('[type="submit"]', HTMLButtonElement);
    bouton.disabled = true;
    try {
      await api.evenements.post('live.php', { token: this.#jeton, nom }, { action: 'creer_equipe' });
    } catch (erreur) {
      console.error('<cs-equipe-atelier>', erreur);
      this.emettre('avis', texteErreur(erreur, 'Création impossible.'));
      this.#envoi = false;
      bouton.disabled = false;
      return;
    }
    this.#envoi = false;
    this.emettre('termine');
  }

  // ── Gabarits ──────────────────────────────────────────────────────────────

  /** Le retour au parcours, pour qui a déjà une équipe. */
  gabaritRetour() {
    return this.#retour && html`<button type="button" class="eq-btn second" data-action="fermer">← Revenir au parcours</button>`;
  }

  /** @param {ListeEquipes} l */
  gabaritAccueil(l) {
    const n = l.equipes.length;
    const mienne = l.equipes.find((e) => e.mienne);
    return html`
      ${mienne && html`<p class="eq-txt">Tu es dans <b>${mienne.nom}</b>. Tu peux en changer quand tu veux.</p>`}
      ${l.peut_creer
        ? html`<button type="button" class="eq-btn" data-vue="creer">➕ Créer une équipe</button>`
        : html`<p class="eq-txt">Le nombre d'équipes est atteint (${l.equipes_max}) : rejoins une équipe existante.</p>`}
      <button type="button" class="eq-btn second" data-vue="liste"${n === 0 && html` disabled`}>🔍 Rejoindre une équipe${n ? ' (' + n + ')' : ' — aucune pour l’instant'}</button>
      ${this.gabaritRetour()}`;
  }

  gabaritCreer() {
    return html`
      <form>
        <label for="eq-nom">Nom de l'équipe</label>
        <input type="text" id="eq-nom" name="nom" maxlength="80" placeholder="Les Composteurs" autocomplete="off">
        <button type="submit" class="eq-btn">Créer et rejoindre</button>
        <button type="button" class="eq-btn second" data-vue="accueil">← Retour</button>
      </form>`;
  }

  /**
   * @param {ListeEquipes} l
   * @param {string} recherche
   */
  gabaritListe(l, recherche) {
    // Mode libre, liste vide : l'animateur n'a pas encore créé les équipes.
    if (!this.#autonome && !l.equipes.length) return html`<p class="eq-txt">Les équipes ne sont pas encore créées.<br>Patiente un instant.</p>`;
    const vues = filtrerEquipes(l.equipes, recherche);
    return html`
      ${vues.map((e) => {
        const couleur = couleurSure(e.couleur);
        return html`
          <button type="button" class="eq-choix" data-equipe="${e.id}"${couleur && html` style="border-left-color: ${couleur}"`}${(this.#envoi || (e.complete && !e.mienne)) && html` disabled`}>
            <span class="eq-nom">${e.nom}</span>
            <span class="eq-nb">${e.mienne && '✓ '}${e.membres}${e.complete && ' · complète'}</span>
          </button>`;
      })}
      ${!vues.length && html`<p class="eq-txt">Aucune équipe à ce nom.</p>`}
      ${this.#autonome ? html`<button type="button" class="eq-btn second" data-vue="accueil">← Retour</button>` : this.gabaritRetour()}`;
  }
}

EquipeAtelier.definir();
