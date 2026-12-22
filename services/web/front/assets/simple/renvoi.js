/* ============================================================================
   renvoi.js — mène à la version simple (/evenement-simple) quand la page
   normale des participants n'a pas démarré : navigateur trop ancien pour la
   lire, ou script jamais arrivé.

   On ne regarde pas le modèle du téléphone, seulement le résultat : une fois
   la page chargée, <cs-evenement> existe-t-il ? S'il existe mais n'a rien
   affiché après quelques secondes (texte de secours encore là), même renvoi.
   Écrit en JavaScript de 2009, comme la page simple : c'est lui qui doit
   marcher là où le reste échoue. Le jeton est commun aux deux pages : personne
   ne perd sa place.
   ============================================================================ */
(function () {
  function partir() {
    location.replace('/evenement-simple' + location.search);
  }
  function secoursVisible() {
    return document.getElementsByClassName('evt-secours').length > 0;
  }
  function verifier() {
    var definie = window.customElements && window.customElements.get('cs-evenement');
    if (!definie) { partir(); return; }
    setTimeout(function () { if (secoursVisible()) partir(); }, 8000);
  }
  // « load » attend les modules de la page, qu'ils aient réussi ou non.
  if (document.readyState === 'complete') verifier();
  else window.addEventListener('load', verifier);
})();
