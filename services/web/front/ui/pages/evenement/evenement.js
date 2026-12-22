/* ============================================================================
   evenement.js — <cs-evenement> : l'écran des participants d'un atelier
   (/evenement), sur leur téléphone. Trois étapes : le code, le pseudo, puis
   l'atelier, qui suit l'animateur par sondage (2,5 s).

   Le jeton. L'inscription rend un jeton, gardé dans le localStorage du
   navigateur sous `evt_token` : recharger la page ou verrouiller son
   téléphone ne fait pas perdre sa place. Il n'est oublié que si le
   participant quitte, si l'atelier est fini, ou si le serveur ne le connaît
   plus. Une simple coupure réseau ne l'efface pas : en parcours commun, plus
   personne ne peut rejoindre un atelier démarré, le perdre serait définitif.

   L'écran d'atelier n'est montré qu'une fois un premier état reçu : basculer
   sur la seule foi d'un jeton donnerait une page vide si le serveur le refuse.

   Les morceaux : <cs-slide-atelier> (la carte et les réponses) et
   <cs-equipe-atelier> (créer, rejoindre, changer d'équipe). La page tient
   le jeton et le sondage ; ils la préviennent par des évènements.

   Usage :
     <cs-evenement></cs-evenement>
     <script type="module" src="/ui/pages/evenement/evenement.js"></script>
   ============================================================================ */
import { api, texteErreur } from '../../socle/api.js';
import { Composant } from '../../socle/composant.js';
import { html } from '../../socle/outils.js';
import { confirmer } from '../../composants/dialogue/dialogue.js';
import { slideAvecClassement } from '../../composants/slide/rendu-slide.js';
import { EquipeAtelier } from './equipe-atelier.js';
import {
  CONNEXION_PERDUE, ECHECS_MAX, SONDAGE_MS, TOUR_BLOQUE_MS, doitChoisirEquipe, equipeAuChoix, lireEchec, resumeEvenement, signatureEcran,
} from './evenement-outils.js';
import { SlideAtelier } from './slide-atelier.js';

/** @typedef {import('./evenement-outils.js').EtatParticipant} EtatParticipant */

/** Où le jeton est gardé. Ne pas renommer : les ateliers en cours le liraient
 *  sous l'ancien nom. */
const CLE_JETON = 'evt_token';

/* Le stockage peut être refusé (navigation privée, réglages) : l'atelier
   marche alors quand même, mais ne survit pas à un rechargement. */
const jeton = {
  lire() {
    try { return localStorage.getItem(CLE_JETON) || ''; } catch { return ''; }
  },
  /** @param {string} valeur */
  garder(valeur) {
    try { localStorage.setItem(CLE_JETON, valeur); } catch { /* cf. ci-dessus */ }
  },
  oublier() {
    try { localStorage.removeItem(CLE_JETON); } catch { /* cf. ci-dessus */ }
  },
};

export class Evenement extends Composant {
  static balise = 'cs-evenement';
  static styles = [
    new URL('../../styles/en-tete.css', import.meta.url),
    new URL('../../styles/slides.css', import.meta.url),
    new URL('./evenement.css', import.meta.url),
  ];

  /** Le code vérifié, à redonner avec le pseudo. */
  #code = '';
  #jeton = '';
  /** Arrête le sondage. @type {(() => void) | null} */
  #arreter = null;
  /** Le serveur a confirmé le jeton : l'atelier est affiché. */
  #enAtelier = false;
  /** Échecs de sondage de suite. */
  #echecs = 0;
  /** Numéro du dernier tour parti, et du dernier dont la réponse a servi : une
   *  réponse plus ancienne que ce qui est affiché est ignorée. */
  #parti = 0;
  #servi = 0;
  /** Heure de départ du tour en cours ; 0 s'il n'y en a pas. */
  #depart = 0;
  /** @type {EtatParticipant | null} */
  #etat = null;
  /** Ce qui est affiché (signatureEcran) ; vide : à redessiner. */
  #signature = '';
  /** Le participant a demandé à revoir les équipes. */
  #changerEquipe = false;

  monter() {
    this.rendre(this.gabarit());
    this.ecouter('submit', '.evt-code', (_f, e) => { e.preventDefault(); this.#verifierCode(); });
    this.ecouter('submit', '.evt-nom', (_f, e) => { e.preventDefault(); this.#rejoindre(); });
    this.ecouter('click', '[data-action="quitter"]', () => this.#demanderQuitter());
    this.ecouter('click', '[data-action="equipe"]', () => {
      this.#changerEquipe = true;
      this.#relancer();
    });
    this.ecouter('repondre', 'cs-slide-atelier', (_s, e) => {
      const { slide, valeur } = /** @type {CustomEvent} */ (e).detail;
      this.#repondre(slide, valeur);
    });
    this.ecouter('suivant', 'cs-slide-atelier', () => this.#suivant());
    this.ecouter('avis', 'cs-equipe-atelier', (_c, e) => this.#message(/** @type {CustomEvent} */ (e).detail));
    this.ecouter('termine', 'cs-equipe-atelier', () => {
      this.#changerEquipe = false;
      this.#relancer();
    });
    this.#suivreHauteur();
    this.aLaFin(() => document.body.classList.remove('evenement-en-cours', 'evenement-h-js'));

    const code = new URLSearchParams(location.search).get('code');
    if (code) this.#champ('[name="code"]').value = code.toUpperCase();
    // Un jeton en mémoire : l'atelier est en cours, on saute la saisie du code
    // (page rechargée, écran verrouillé, retour sur l'onglet).
    this.#jeton = jeton.lire();
    if (this.#jeton) {
      this.#montrer('code');
      this.#message('Reprise de ta session…', true);
      this.#suivreAtelier();
    } else {
      this.#montrer('code');
    }
  }

  // ── Étapes 1 et 2 : code, pseudo ──────────────────────────────────────────

  async #verifierCode() {
    const code = this.#champ('[name="code"]').value;
    const liberer = this.#occuper('.evt-code [type="submit"]', 'Vérification…');
    if (!liberer) return;
    this.#effacerMessage();
    try {
      const d = await api.evenements.get('rejoindre.php', { action: 'verifier_code', code });
      if (!d.ouvert) {
        this.#message("Cet événement n'accepte pas encore d'inscription.");
        return;
      }
      this.#code = code.trim().toUpperCase();
      this.rendre(html`<div class="evt-titre">${d.titre}</div><div class="evt-resume">${resumeEvenement(d)}</div>`, this.trouver('.evt-fiche'));
      this.#montrer('nom');
    } catch (erreur) {
      console.error('<cs-evenement>', erreur);
      this.#message(texteErreur(erreur, 'Code invalide.'));
    } finally {
      liberer();
    }
  }

  async #rejoindre() {
    const liberer = this.#occuper('.evt-nom [type="submit"]', 'Inscription…');
    if (!liberer) return;
    this.#effacerMessage();
    try {
      const d = await api.evenements.post('rejoindre.php', { code: this.#code, nom_affiche: this.#champ('[name="nom"]').value.trim() }, { action: 'rejoindre' });
      this.#jeton = d.token;
      jeton.garder(d.token);
      this.#nettoyerAdresse();
      this.#suivreAtelier();
    } catch (erreur) {
      console.error('<cs-evenement>', erreur);
      this.#message(texteErreur(erreur, 'Inscription impossible, réessaie.'));
    } finally {
      liberer();
    }
  }

  /** Le code n'a plus rien à faire dans l'adresse : partagé ou rechargé, le
   *  lien renverrait vers un atelier peut-être fini. */
  #nettoyerAdresse() {
    if (location.search) history.replaceState(null, '', location.pathname);
  }

  // ── Étape 3 : l'atelier ───────────────────────────────────────────────────

  #suivreAtelier() {
    this.#enAtelier = false;
    this.#echecs = 0;
    this.#changerEquipe = false;
    this.#signature = '';
    if (this.#arreter) this.#arreter();
    this.#arreter = this.minuterie(SONDAGE_MS, () => this.#tour());
    this.#relancer();
  }

  /** Un tour tout de suite. Les réponses déjà en route datent d'avant l'action
   *  qui le demande : elles ne serviront pas. */
  #relancer() {
    this.#perimer();
    this.#signature = '';
    this.#tour();
  }

  #perimer() {
    this.#servi = this.#parti;
    this.#depart = 0;
  }

  async #tour() {
    if (!this.#jeton) return;
    if (this.#depart && Date.now() - this.#depart < TOUR_BLOQUE_MS) return;
    const numero = ++this.#parti;
    this.#depart = Date.now();
    /** @type {EtatParticipant | null} */
    let d = null;
    /** @type {unknown} */
    let echec = null;
    try {
      d = await api.evenements.get('live.php', { action: 'etat', token: this.#jeton });
    } catch (erreur) {
      echec = erreur;
    }
    if (numero === this.#parti) this.#depart = 0;
    if (numero <= this.#servi) return;
    this.#servi = numero;
    if (!d) {
      this.#echouer(echec);
      return;
    }
    // L'animateur a terminé ou annulé : la salle se vide.
    if (d.sortir) {
      this.#quitter(d.motif || "L'atelier est terminé.", { oublier: true });
      return;
    }
    this.#echecs = 0;
    if (!this.#enAtelier) {
      this.#enAtelier = true;
      this.#effacerMessage();
      this.#montrer('atelier');
    }
    await this.#afficher(d);
  }

  /** @param {unknown} erreur */
  #echouer(erreur) {
    const e = lireEchec(erreur);
    if (e.perdue) {
      this.#quitter('Ta session a expiré, entre à nouveau le code.', { oublier: true });
      return;
    }
    console.error('<cs-evenement>', erreur);
    this.#echecs++;
    // Rien n'est encore affiché et le serveur explique son refus : inutile
    // d'insister. Dans tous les autres cas, quelques essais.
    if (this.#echecs < ECHECS_MAX && (this.#enAtelier || !e.serveur)) return;
    this.#quitter(e.motif === CONNEXION_PERDUE ? CONNEXION_PERDUE + ' Recharge la page pour reprendre ta place.' : e.motif, { oublier: e.definitive });
  }

  /**
   * Retour à la saisie du code.
   * @param {string} message
   * @param {{ oublier: boolean, ok?: boolean }} options  oublier : le jeton ne
   *   sert plus. Sinon il reste, et recharger la page reprend l'atelier.
   */
  #quitter(message, { oublier, ok = false }) {
    if (this.#arreter) this.#arreter();
    this.#arreter = null;
    this.#perimer();
    if (oublier) jeton.oublier();
    this.#jeton = '';
    this.#code = '';
    this.#enAtelier = false;
    this.#etat = null;
    this.#signature = '';
    this.#changerEquipe = false;
    this.#slide().vider();
    this.removeAttribute('data-theme-slide');
    this.#nettoyerAdresse();
    this.#champ('[name="code"]').value = '';
    this.#montrer('code');
    this.#message(message, ok);
  }

  async #demanderQuitter() {
    const oui = await confirmer({
      titre: "Quitter l'atelier ?",
      texte: 'Tu reviendras à la page des événements. Pour revenir dans cet atelier, il faudra saisir le code à nouveau.',
      valider: 'Quitter',
      danger: true,
    });
    // L'atelier a pu se terminer pendant la question.
    if (oui && this.#jeton) this.#quitter("Tu as quitté l'atelier.", { oublier: true, ok: true });
  }

  /** @param {EtatParticipant} d */
  async #afficher(d) {
    this.#etat = d;
    // Charte des cartes de cet événement (cf. styles/slides.css).
    const theme = (d.evenement && d.evenement.theme) || 'foret';
    this.setAttribute('data-theme-slide', theme);
    this.rendreSiChange(this.gabaritQui(d), this.trouver('.evt-qui'));

    const choix = doitChoisirEquipe(d, this.#changerEquipe);
    const signature = signatureEcran(d, choix);
    if (signature === this.#signature) {
      if (choix) this.#equipe().rafraichir();
      return;
    }
    this.#signature = signature;

    if (choix) {
      this.#panneau('equipe');
      this.#equipe().ouvrir({ jeton: this.#jeton, autonome: d.mode_equipes === 'autonome', retour: !!d.equipe });
      return;
    }
    const slide = d.slide;
    if (d.ecran !== 'slide' || !slide) {
      this.rendre(this.gabaritAttente(d), this.trouver('.evt-attente'));
      this.#panneau('attente');
      return;
    }
    // Le classement se demande AVANT de dessiner : la carte l'intègre.
    let classement = null;
    if (slideAvecClassement(slide)) {
      try {
        const c = await api.evenements.get('live.php', { action: 'classement', token: this.#jeton });
        classement = { ...c, joueurs: c.joueurs || [], equipes: c.equipes || [] };
      } catch (erreur) {
        console.error('<cs-evenement>', erreur);
      }
      if (this.#signature !== signature) return; // l'écran a changé entre-temps
    }
    this.#panneau('slide');
    this.#slide().montrer({
      slide,
      repond: !!d.repond,
      maReponse: d.ma_reponse || null,
      position: d.index !== undefined && d.total !== undefined ? { index: d.index, total: d.total } : null,
      classement,
      points: d.participant.points,
      papier: theme === 'papier',
      individuel: d.evenement.mode === 'individuel',
    });
  }

  /**
   * @param {number} slide
   * @param {unknown} valeur
   */
  async #repondre(slide, valeur) {
    let d;
    try {
      d = await api.evenements.post('live.php', { token: this.#jeton, slide_id: slide, reponse: JSON.stringify(valeur) }, { action: 'repondre' });
    } catch (erreur) {
      if (!this.#jeton) return;
      if (lireEchec(erreur).perdue) {
        this.#quitter('Ta session a expiré.', { oublier: true });
        return;
      }
      console.error('<cs-evenement>', erreur);
      this.#message(texteErreur(erreur, 'Impossible de répondre.'));
      this.#relancer();
      return;
    }
    this.#effacerMessage();
    const etat = this.#etat;
    if (!etat || !etat.slide || etat.slide.id !== slide) {
      if (this.#jeton) this.#relancer(); // l'animateur est déjà passé à la suite
      return;
    }
    // La correction est arrivée avec la réponse : on l'affiche sans attendre.
    // Un sondage parti avant ne la connaît pas, il redessinerait la question.
    this.#perimer();
    this.#signature = '';
    this.#afficher({ ...etat, slide: d.slide, ma_reponse: d.ma_reponse, participant: { ...etat.participant, points: d.points_total } });
  }

  async #suivant() {
    try {
      await api.evenements.post('live.php', { token: this.#jeton }, { action: 'suivant' });
    } catch (erreur) {
      console.error('<cs-evenement>', erreur);
      this.#message(texteErreur(erreur, 'Impossible.'));
      this.#slide().debloquer();
      return;
    }
    this.#effacerMessage();
    this.#relancer();
  }

  // ── Affichage ─────────────────────────────────────────────────────────────

  /** @param {'code' | 'nom' | 'atelier'} etape */
  #montrer(etape) {
    this.trouver('.evt-code').hidden = etape !== 'code';
    this.trouver('.evt-inscription').hidden = etape !== 'nom';
    this.trouver('.evt-atelier').hidden = etape !== 'atelier';
    this.trouver('.en-tete').hidden = etape === 'atelier';
    this.trouver('.evt-barre').hidden = etape !== 'atelier';
    // En atelier, la page occupe exactement l'écran, sur la scène du thème.
    const atelier = etape === 'atelier';
    this.classList.toggle('en-atelier', atelier);
    this.classList.toggle('sl-scene', atelier);
    document.body.classList.toggle('evenement-en-cours', atelier);
  }

  /** @param {'slide' | 'equipe' | 'attente'} nom */
  #panneau(nom) {
    if (nom !== 'slide') this.#slide().vider(); // une vidéo ne doit pas continuer cachée
    this.trouver('cs-slide-atelier').hidden = nom !== 'slide';
    this.trouver('cs-equipe-atelier').hidden = nom !== 'equipe';
    this.trouver('.evt-attente').hidden = nom !== 'attente';
  }

  #slide() {
    return this.trouver('cs-slide-atelier', SlideAtelier);
  }

  #equipe() {
    return this.trouver('cs-equipe-atelier', EquipeAtelier);
  }

  /** @param {string} selecteur */
  #champ(selecteur) {
    return this.trouver(selecteur, HTMLInputElement);
  }

  /** @param {string} texte @param {boolean} [ok] */
  #message(texte, ok = false) {
    const zone = this.trouver('.evt-msg');
    zone.textContent = texte;
    zone.className = 'evt-msg ' + (ok ? 'ok' : 'ko');
    zone.hidden = false;
  }

  #effacerMessage() {
    this.trouver('.evt-msg').hidden = true;
  }

  /**
   * Désactive un bouton le temps d'un envoi ; null s'il l'est déjà.
   * @param {string} selecteur
   * @param {string} attente
   */
  #occuper(selecteur, attente) {
    const bouton = this.trouver(selecteur, HTMLButtonElement);
    if (bouton.disabled) return null;
    const texte = bouton.textContent;
    bouton.disabled = true;
    bouton.textContent = attente;
    return () => {
      bouton.disabled = false;
      bouton.textContent = texte;
    };
  }

  /* La page d'atelier fait 100dvh. Un navigateur qui ignore dvh retomberait
     sur 100vh, qui compte la barre d'adresse rétractable : le bas de la carte,
     et ses boutons, passeraient sous le bord. innerHeight donne la hauteur
     réellement visible. */
  #suivreHauteur() {
    if (window.CSS && CSS.supports && CSS.supports('height', '100dvh')) return;
    const suivre = () => document.body.style.setProperty('--h-ecran', window.innerHeight + 'px');
    document.body.classList.add('evenement-h-js');
    suivre();
    this.ecouterSur(window, 'resize', suivre);
    this.ecouterSur(window, 'orientationchange', suivre);
  }

  // ── Gabarits ──────────────────────────────────────────────────────────────

  gabarit() {
    return html`
      <div class="evt-barre" hidden>
        <span class="evt-qui"></span>
        <!-- Sortie toujours offerte, même si l'atelier tourne mal. -->
        <button type="button" class="evt-quitter" data-action="quitter">Quitter</button>
      </div>

      <header class="en-tete">
        <div class="en-tete-pastille">🎟️ Événement</div>
        <h1 class="en-tete-titre">Rejoindre un événement</h1>
        <p class="en-tete-phrase">Entre le code communiqué en salle, ou scanne le QR affiché.</p>
      </header>

      <div class="evt-carte">
        <div class="evt-msg" role="status" hidden></div>

        <form class="evt-code">
          <div class="evt-champ">
            <label for="evt-code">Code de l'événement</label>
            <input type="text" id="evt-code" name="code" class="evt-saisie-code" maxlength="6" placeholder="482913" autocomplete="off" autocapitalize="characters" required>
          </div>
          <button type="submit" class="evt-btn">Continuer</button>
        </form>

        <div class="evt-inscription" hidden>
          <div class="evt-fiche"></div>
          <form class="evt-nom">
            <div class="evt-champ">
              <label for="evt-nom">Ton pseudo pour l'atelier</label>
              <input type="text" id="evt-nom" name="nom" maxlength="100" placeholder="ex : Ver de terre masqué" autocomplete="off" required>
              <div class="evt-aide">Il sera visible des autres participants. Prénom ou surnom, comme tu préfères : pas besoin de ton nom complet.</div>
            </div>
            <button type="submit" class="evt-btn">Je participe</button>
            <p class="evt-rgpd">Ton pseudo, ton équipe et tes réponses servent au déroulé de l'atelier et sont anonymisés 6 mois après. <a href="/confidentialite#traitements" target="_blank" rel="noopener">En savoir plus</a></p>
          </form>
        </div>

        <div class="evt-atelier" hidden>
          <div class="evt-attente" hidden></div>
          <cs-equipe-atelier hidden></cs-equipe-atelier>
          <!-- .sl-cadre (styles/slides.css) : la carte tient entière dedans. -->
          <cs-slide-atelier class="sl-cadre" hidden></cs-slide-atelier>
        </div>
      </div>`;
  }

  /** @param {EtatParticipant} d */
  gabaritQui(d) {
    // L'équipe se touche quand on peut en changer ; le crayon le signale.
    const equipe = d.equipe && (equipeAuChoix(d.mode_equipes)
      ? html` <button type="button" class="evt-eq" data-action="equipe" title="Changer d'équipe">— ${d.equipe.nom} ✎</button>`
      : html` <span class="evt-eq">— ${d.equipe.nom}</span>`);
    return html`👤 ${d.participant.nom} · ${d.participant.points || 0} pts${equipe}`;
  }

  /** @param {EtatParticipant} d */
  gabaritAttente(d) {
    return html`
      <div class="evt-emoji">🌱</div>
      <div class="evt-titre">Bienvenue ${d.participant.nom} !</div>
      <div class="evt-txt">L'animateur va bientôt démarrer.<br>Garde cet écran ouvert.</div>
      <div class="evt-points"><span></span><span></span><span></span></div>`;
  }
}

Evenement.definir();
