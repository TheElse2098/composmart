<?php
/**
 * Contrôleur unique des pages /evenements-admin.
 *
 * Même principe que courses-api/admin-pages/controleur.php : pour quiconque
 * n'est pas administrateur, l'URL est indiscernable d'une URL inexistante
 * (même 404, aucun en-tête distinctif). Les gabarits vivent hors de la racine
 * web (/var/www/evenements-admin-vues/) pour ne pas être atteignables même en
 * devinant leur nom.
 *
 * Différence avec courses-api : ce service n'a pas accès à la table `users`
 * (db-core, base séparée). isAdmin est donc vérifié via un appel interne à
 * auth-api (secret partagé, même domaine de confiance que audit_log()/
 * crediter_xp() dans shared/_guard.php) plutôt qu'une requête SQL locale.
 * Un échec réseau vers auth-api est traité comme un refus, jamais comme un
 * accès accordé par défaut.
 *
 * Routes :
 *   /evenements-admin                → liste des événements + création
 *   /evenements-admin/parcours       → bibliothèque de parcours
 *   /evenements-admin/parcours/<id>  → éditeur d'un parcours
 *   /evenements-admin/anecdotes      → banque d'anecdotes
 *   /evenements-admin/images         → banque d'images
 *   /evenements-admin/<id>           → console d'un événement
 *   /evenements-admin/<id>/deroule   → son déroulé, dans l'éditeur de parcours
 */
ob_start();
error_reporting(0);
ini_set('display_errors', 0);
require_once __DIR__ . '/api/_guard.php';
secure_session_start();

const VUES = '/var/www/evenements-admin-vues';

function introuvable() {
    ob_clean();
    http_response_code(404);
    header('Content-Type: text/html; charset=utf-8');
    $page = VUES . '/404.html';
    echo is_file($page) ? file_get_contents($page) : '<h1>404</h1>';
    exit;
}

// ── Garde ──────────────────────────────────────────────────────────────────
// est_admin_via_auth() : shared/_guard.php (partagé avec /jeux-admin).
if (empty($_SESSION['user_id'])) introuvable();
if (!est_admin_via_auth((int)$_SESSION['user_id'])) introuvable();

// ── Routage ────────────────────────────────────────────────────────────────
$chemin = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
// Seulement /evenements-admin et /evenements-admin/… : « /evenements-adminxyz » arrive aussi ici (cf.
// htaccess-racine) et doit valoir une adresse inexistante.
if (!preg_match('#^/evenements-admin(/|$)#', (string)$chemin)) introuvable();
$chemin = trim(preg_replace('#^/evenements-admin#', '', $chemin), '/');
$seg    = $chemin === '' ? [] : array_map('rawurldecode', explode('/', $chemin));

function rendre($vue) {
    $page = VUES . '/' . $vue;
    if (!is_file($page)) introuvable();
    ob_clean();
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: private, no-store');
    echo file_get_contents($page);
    exit;
}

// Chaque vue est une coquille : le composant lit dans l'adresse ce qu'il doit
// montrer (services/web/front/ui/admin/ateliers/).

// /evenements-admin — liste des événements et création
if (count($seg) === 0) rendre('liste.html');

// Banques partagées par tous les parcours
if (count($seg) === 1 && $seg[0] === 'anecdotes') rendre('anecdotes.html');
if (count($seg) === 1 && $seg[0] === 'images') rendre('images.html');

// Bibliothèque de parcours, et l'éditeur d'un parcours
if (count($seg) === 1 && $seg[0] === 'parcours') rendre('parcours.html');
if (count($seg) === 2 && $seg[0] === 'parcours' && ctype_digit($seg[1])) rendre('parcours-edition.html');

// /<id> — console d'un événement ; /<id>/deroule — son déroulé, dans le MÊME
// éditeur que les parcours : les types de slides, leurs formulaires et leur
// validation sont identiques, seule la table visée change.
if (count($seg) === 1 && ctype_digit($seg[0])) rendre('suivi.html');
if (count($seg) === 2 && ctype_digit($seg[0]) && $seg[1] === 'deroule') rendre('parcours-edition.html');

introuvable();
