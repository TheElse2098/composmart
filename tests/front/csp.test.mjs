/* ============================================================================
   La politique de contenu (helm/composmart/values.yaml, ingress.csp) autorise
   ce que le front utilise, et rien de plus pour les scripts.
   ============================================================================ */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const RACINE = new URL('../../', import.meta.url);
const lire = (/** @type {string} */ f) => readFileSync(new URL(f, RACINE), 'utf8');

const valeurs = lire('helm/composmart/values.yaml');
const bloc = valeurs.slice(valeurs.indexOf('\n  csp:'), valeurs.indexOf('\n  routes:'));
/** Directive → sources. @type {Map<string, string[]>} */
const regles = new Map([...bloc.matchAll(/^\s+- "([^"]+)"/gm)].map((m) => {
  const [nom, ...sources] = m[1].split(' ');
  return [nom, sources];
}));
const sources = (/** @type {string} */ d) => regles.get(d) ?? [];

/** Les fichiers de ui/ et de assets/simple, sans leurs commentaires. */
const code = ['services/web/front/ui/', 'services/web/front/assets/simple/'].flatMap((dossier) => readdirSync(new URL(dossier, RACINE), { recursive: true })
  .map((f) => String(f).replace(/\\/g, '/')).filter((f) => f.endsWith('.js'))
  .map((f) => ({ f: dossier + f, source: lire(dossier + f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '') })));

test('csp : mode connu, scripts du site seulement', () => {
  assert.match(bloc, /\n {4}mode: (signaler|bloquer)\r?\n/);
  assert.deepEqual(sources('script-src'), ["'self'"]);
  assert.deepEqual(sources('default-src'), ["'self'"]);
  assert.deepEqual(sources('object-src'), ["'none'"]);
  for (const d of ['base-uri', 'form-action', 'frame-ancestors']) assert.deepEqual(sources(d), ["'self'"], d);
  assert.ok(![...regles.values()].flat().includes('*'));
});

test('csp : aucune page ne contient de script en ligne, d’attribut on…= ni de script extérieur', () => {
  const dossiers = ['services/web/front/', 'services/courses-api/admin-pages/vues/', 'services/games-api/admin-pages/vues/', 'services/evenements-api/admin-pages/vues/'];
  let pages = 0;
  for (const d of dossiers) {
    for (const f of readdirSync(new URL(d, RACINE)).filter((x) => x.endsWith('.html'))) {
      pages++;
      const page = lire(d + f).replace(/<!--[\s\S]*?-->/g, '');
      for (const [, attributs] of page.matchAll(/<script\b([^>]*)>/g)) assert.match(attributs, /\bsrc="\/(?!\/)/, d + f);
      assert.doesNotMatch(page, /<[^>]+\son[a-z]+=|javascript:/i, d + f);
    }
  }
  assert.ok(pages > 30);
  for (const { f, source } of code) assert.doesNotMatch(source, /\beval\(|new Function\(|["'`]javascript:/, f);
});

test('csp : les services extérieurs du front sont autorisés, et eux seuls', () => {
  // Appels réseau : une instance d'Api par service.
  const api = code.find((x) => x.f.endsWith('socle/api.js'))?.source ?? '';
  const appels = [...api.matchAll(/new Api\('(https:\/\/[^/']+)/g)].map((m) => m[1]);
  assert.deepEqual(sources('connect-src'), ["'self'", ...appels]);
  // Lecteurs vidéo : les seules iframes du site.
  const integration = code.find((x) => x.f.endsWith('video/integration.js'))?.source ?? '';
  const lecteurs = [...integration.matchAll(/source: '(https:\/\/[^/']+)/g)].map((m) => m[1]);
  assert.equal(lecteurs.length, 2);
  assert.deepEqual(sources('frame-src'), lecteurs);
  // Les images (dont les tuiles de la carte) et les sons peuvent venir d'ailleurs, en https.
  for (const d of ['img-src', 'media-src']) assert.ok(sources(d).includes('https:') && sources(d).includes('blob:'), d);
});
