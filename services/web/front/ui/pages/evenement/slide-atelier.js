/* ============================================================================
   slide-atelier.js — <cs-slide-atelier> : la carte d'une slide sur le
   téléphone d'un participant, ses réponses, et le bouton « Suivant » du
   parcours individuel.

   La carte vient de composants/slide/rendu-slide.js, le même générateur que
   la console : la salle et les téléphones montrent la même chose. Ici, on
   ne fait que lire ce que le participant y saisit.

   La page le règle par montrer() et reçoit deux évènements :
     « repondre » { slide, valeur }   le participant a répondu
     « suivant »                      il veut avancer (parcours individuel)
   Tant qu'elle n'a pas redessiné la carte, un second appui ne part pas.

   Parcours individuel : rien n'empêcherait de traverser l'atelier sans rien
   lire. « Suivant » s'ouvre donc quand on a répondu, quand la vidéo ou le son
   est fini, ou après quelques secondes de lecture. Le bouton est toujours
   là, avec son motif : absent, il se lisait comme une page cassée. Une vidéo
   YouTube ou Vimeo ne dit rien de sa lecture : elle suit la dernière règle.
   ============================================================================ */
import { Composant } from '../../socle/composant.js';
import { ajusterMedias, ouvrirFacade } from '../../composants/slide/media-slide.js';
import { rejouer, rendreSlide } from '../../composants/slide/rendu-slide.js';
import { html } from '../../socle/outils.js';
import { LECTURE_MINI } from './evenement-outils.js';

/**
 * @typedef {object} CarteAtelier
 * @property {import('./evenement-outils.js').SlidePublique} slide
 * @property {boolean} repond
 * @property {{ reponse: any, points: number, correct: boolean | null } | null} maReponse
 * @property {{ index: number, total: number } | null} position
 * @property {any} classement
 * @property {number} points
 * @property {boolean} papier
 * @property {boolean} individuel
 */

export class SlideAtelier extends Composant {
  static balise = 'cs-slide-atelier';
  static styles = [new URL('./slide-atelier.css', import.meta.url)];

  /** @type {CarteAtelier | null} */
  #carte = null;
  /** Une réponse est partie : la carte ne répond plus jusqu'au prochain dessin. */
  #envoi = false;
  /** Mot-mystère : les tuiles posées, dans l'ordre, pour chaque mot.
   *  @type {Map<string, { lettre: string, tuile: string }[]>} */
  #mots = new Map();
  /** Arrête le compte à rebours de « Suivant ». @type {(() => void) | null} */
  #arreter = null;

  monter() {
    this.ecouter('click', '[data-rep]', (b) => this.#choisir(b));
    this.ecouter('click', '#slValider', () => this.#valider());
    this.ecouter('click', '.sl__mm-tile', (t) => this.#poserTuile(t));
    this.ecouter('click', '.sl__mm-slot', (c) => this.#reprendreTuile(c));
    this.ecouter('click', '[data-suivant]', (b) => {
      if (!(b instanceof HTMLButtonElement) || b.disabled) return;
      b.disabled = true;
      this.emettre('suivant');
    });
    this.ecouter('click', '.video-facade-btn', (b) => ouvrirFacade(b));
    this.ecouter('click', '[data-rejouer]', (b) => rejouer(b));
  }

  /** @param {CarteAtelier} carte */
  montrer(carte) {
    this.apresMontage(() => {
      this.#oublier();
      this.#carte = carte;
      this.rendre(rendreSlide(carte.slide, {
        interactif: carte.repond,
        maReponse: carte.maReponse,
        position: carte.position,
        classement: carte.classement,
        moiPoints: carte.points,
        papier: carte.papier,
      }));
      if (carte.individuel) this.#poserSuivant(carte);
      // Le cadre d'un média prend ses vraies proportions une fois dans la page.
      ajusterMedias(this);
    });
  }

  vider() {
    this.apresMontage(() => {
      this.#oublier();
      this.#carte = null;
      this.rendre(html``);
    });
  }

  /** « Suivant » n'a pas abouti : on peut réessayer. */
  debloquer() {
    const b = this.querySelector('[data-suivant]');
    if (b instanceof HTMLButtonElement) b.disabled = false;
  }

  #oublier() {
    if (this.#arreter) this.#arreter();
    this.#arreter = null;
    this.#envoi = false;
    this.#mots.clear();
  }

  // ── Répondre ──────────────────────────────────────────────────────────────

  /** La carte, si elle attend encore une réponse. */
  #aRepondre() {
    const c = this.#carte;
    return c && c.repond && !c.maReponse && !this.#envoi ? c : null;
  }

  /** @param {CarteAtelier} carte @param {unknown} valeur */
  #envoyer(carte, valeur) {
    this.#envoi = true;
    for (const x of this.tous('.sl__rep, #slValider')) {
      if (x instanceof HTMLButtonElement) x.disabled = true;
    }
    this.emettre('repondre', { slide: carte.slide.id, valeur });
  }

  /** @param {HTMLElement} bouton */
  #choisir(bouton) {
    const carte = this.#aRepondre();
    if (!carte) return;
    // Plusieurs bonnes réponses : on coche, « Valider » enverra.
    if (this.#multiple(carte)) bouton.classList.toggle('sl__rep--choisie');
    else this.#envoyer(carte, Number(bouton.dataset.rep));
  }

  /** @param {CarteAtelier} carte */
  #multiple(carte) {
    return carte.slide.type === 'quiz' && !!(carte.slide.contenu || {}).multiple;
  }

  #valider() {
    const carte = this.#aRepondre();
    if (!carte) return;
    const { type } = carte.slide;
    if (type === 'estimation') {
      const v = this.trouver('#slEstim', HTMLInputElement).value;
      if (v !== '') this.#envoyer(carte, Number(v));
    } else if (type === 'question_ouverte') {
      const v = this.trouver('#slOuverte', HTMLTextAreaElement).value.trim();
      if (v !== '') this.#envoyer(carte, v);
    } else if (type === 'jeu') {
      const nombres = (carte.slide.contenu || {}).jeu === 'temps-decompo';
      this.#envoyer(carte, this.tous('[data-jeu]').map((x) => {
        const v = x instanceof HTMLInputElement || x instanceof HTMLSelectElement ? x.value : '';
        return nombres ? Number(v || 0) : v;
      }));
    } else if (this.#multiple(carte)) {
      const choisies = this.tous('.sl__rep--choisie[data-rep]').map((b) => Number(b.dataset.rep));
      if (choisies.length) this.#envoyer(carte, choisies);
    }
  }

  /* Mot-mystère : une tuile va dans la première case libre, une case pleine
     rend sa tuile. Le mot est recopié dans le champ caché [data-jeu], lu par
     « Valider » comme les autres jeux. Pas de vérification mot à mot : la
     réponse reste au serveur tant que la slide n'est pas validée. */

  /** @param {HTMLElement} tuile */
  #poserTuile(tuile) {
    if (!this.#aRepondre() || !(tuile instanceof HTMLButtonElement) || tuile.disabled) return;
    const [mot] = (tuile.dataset.mmTile || '').split('-');
    const pose = this.#mots.get(mot) || [];
    if (pose.length >= this.#cases(mot).length) return;
    tuile.disabled = true;
    pose.push({ lettre: tuile.textContent || '', tuile: tuile.dataset.mmTile || '' });
    this.#mots.set(mot, pose);
    this.#dessinerMot(mot);
  }

  /** @param {HTMLElement} case_ */
  #reprendreTuile(case_) {
    if (!this.#aRepondre()) return;
    const [mot, rang] = (case_.dataset.mmSlot || '').split('-');
    const pose = this.#mots.get(mot) || [];
    const [retiree] = pose.splice(Number(rang), 1);
    if (!retiree) return;
    const tuile = this.querySelector('[data-mm-tile="' + retiree.tuile + '"]');
    if (tuile instanceof HTMLButtonElement) tuile.disabled = false;
    this.#dessinerMot(mot);
  }

  /** @param {string} mot */
  #cases(mot) {
    return this.tous('[data-mm-slots="' + mot + '"] .sl__mm-slot');
  }

  /** @param {string} mot */
  #dessinerMot(mot) {
    const pose = this.#mots.get(mot) || [];
    this.#cases(mot).forEach((c, i) => {
      c.textContent = pose[i] ? pose[i].lettre : '';
      c.classList.toggle('filled', !!pose[i]);
    });
    this.trouver('[data-jeu="' + mot + '"]', HTMLInputElement).value = pose.map((p) => p.lettre).join('');
  }

  // ── « Suivant » du parcours individuel ────────────────────────────────────

  /** @param {CarteAtelier} carte */
  #poserSuivant(carte) {
    const sl = this.querySelector('.sl');
    // Une slide à saisie porte déjà « Valider » : « Suivant » viendra après.
    if (!sl || sl.querySelector('#slValider')) return;
    let pied = sl.querySelector('.sl__actions');
    if (!pied) {
      pied = document.createElement('div');
      pied.className = 'sl__actions';
      const illustration = sl.querySelector('.sl__illu');
      if (illustration) illustration.before(pied);
      else sl.append(pied);
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sl__action';
    b.dataset.suivant = '';
    pied.append(b);

    /** @param {string} motif */
    const bloquer = (motif) => { b.disabled = true; b.textContent = motif; };
    const ouvrir = () => { b.disabled = false; b.textContent = 'Suivant →'; };

    const p = carte.position;
    if (p && p.index >= p.total - 1) { bloquer('🏁 Parcours terminé'); return; }
    if (carte.repond && !carte.maReponse) { bloquer('Réponds pour continuer'); return; }

    const lecteur = /** @type {HTMLMediaElement | null} */ (this.querySelector('video, audio'));
    if (lecteur) {
      bloquer("Écoute jusqu'au bout");
      lecteur.addEventListener('ended', ouvrir, { once: true });
      // « ended » ne vient pas toujours quand on saute à la fin : à moins
      // d'une seconde du terme, c'est lu.
      const surveiller = () => {
        if (!lecteur.duration || lecteur.currentTime < lecteur.duration - 1) return;
        lecteur.removeEventListener('timeupdate', surveiller);
        ouvrir();
      };
      lecteur.addEventListener('timeupdate', surveiller);
      // Fichier illisible : on ne bloque pas quelqu'un sur un son mort.
      lecteur.addEventListener('error', ouvrir, { once: true });
      return;
    }

    let reste = LECTURE_MINI;
    bloquer('Suivant → ' + reste);
    this.#arreter = this.minuterie(1000, () => {
      reste--;
      if (reste > 0) { b.textContent = 'Suivant → ' + reste; return; }
      if (this.#arreter) this.#arreter();
      this.#arreter = null;
      ouvrir();
    });
  }
}

SlideAtelier.definir();
