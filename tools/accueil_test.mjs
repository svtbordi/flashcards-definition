// Test de l'accueil en bandeaux (déc. 2026) : fenêtres de sauvegarde et d'installation, menu ☰, entraînement libre,
// lien « Mes chapitres », schémas du jour (2 au plus, légender puis dessiner) et conservation d'une ancienne progression.
// Usage : python tools/build_schemas.py source/schemas www/data/schemas.json && node tools/accueil_test.mjs [dossier www]
import { chromium, devices } from 'playwright';
import { spawn } from 'node:child_process';

const dir = process.argv[2] || 'www';
const PORT = 8793;
const URL = `http://localhost:${PORT}/`;
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--directory', dir], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
let fails = 0;
const check = (ok, msg) => { console.log(ok ? 'OK  ' : 'ÉCHEC', msg); if (!ok) fails += 1; };
const errors = [];
const browser = await chromium.launch();
const KEY = 'fc-bcpst-v1';
const iso = d => new Date(Date.now() - d * 864e5).toISOString();

async function open(ctxOpts, store) {
  const ctx = await browser.newContext({ ...ctxOpts, serviceWorkers: 'block', acceptDownloads: true });
  if (store) await ctx.addInitScript(([k, v]) => { if (!localStorage.getItem(k)) localStorage.setItem(k, v); }, [KEY, JSON.stringify(store)]);
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(URL);
  await page.waitForSelector('#app .tiles, #app h2');
  return page;
}
const saved = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);

// ancienne progression : une carte, un journal vieux de 20 jours, des légendes de schémas, un dessin
const schemas = (await (await fetch(URL + 'data/schemas.json')).json()).schemas;
const inC1 = schemas.filter(s => s.chapitre.startsWith('SV-C-1'));
const [scA, scB, scC] = inC1;
// comme normTerm de app.js
const norm = t => String(t).trim().toLowerCase().replace(/œ/g, 'oe').replace(/’/g, "'").replace(/ /g, ' ')
  .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ');
const card = (due, stab) => ({ due, stability: stab, difficulty: 5, elapsed_days: 0, scheduled_days: stab, learning_steps: 0, reps: 3, lapses: 0, state: 2, last_review: iso(stab) });
const schemaCards = {};
for (const l of scA.legendes) schemaCards[`${scA.id}#${norm(l.terme)}`] = card(iso(5), 20); // A : légendes sues, à dessiner
for (const l of scB.legendes) schemaCards[`${scB.id}#${norm(l.terme)}`] = card(iso(1), 3); // B : légendes à revoir
const old = {
  cards: { x: card(iso(1), 3) }, log: [{ t: iso(20), id: 'x', r: 3 }], days: {}, settings: {}, selection: [], picked: [],
  mesChapitres: ['SV-C-1', '@methodes'], schemaCards, schemaLog: [{ t: iso(4), id: `${scB.id}#a`, ok: 1 }],
  schemaDraw: { [scC.id]: [{ t: iso(3), ok: 2, n: 4 }] },
  ui: { installLater: '', backupLater: '', lastBackup: iso(20), restoreSeen: true },
};

// --- ordinateur, ancienne progression ---
const p = await open({ viewport: { width: 1100, height: 900 } }, old);
await p.waitForSelector('.modal', { timeout: 3000 }).catch(() => {});
check(await p.$('#ban-back') !== null, 'fenêtre de sauvegarde après 20 jours');
check(await p.$('#ban-inst') === null, 'pas de fenêtre d’installation sur ordinateur');
await p.click('#ban-back-later');
check(await p.$('.modal') === null, '« Plus tard » ferme la fenêtre');
let st = await saved(p);
check(!!st.ui.backupLater && Object.keys(st.schemaCards).length === Object.keys(schemaCards).length && st.schemaDraw[scC.id].length === 1 && !!st.cards.x,
  'ancienne progression conservée (cartes, légendes, dessins)');
await p.reload(); await p.waitForSelector('.tiles');
check(await p.$('#ban-back') === null, 'pas de fenêtre au rechargement (repoussée de 2 jours)');

// bandeaux
check(await p.$$eval('.tiles > button', b => b.length) === 2, 'Aujourd’hui : 2 cases (flashcards, schémas)');
check(await p.$$eval('.free > button', b => b.length) === 3, 'Entraînement libre : 3 boutons');
const order = await p.$$eval('#app > *', els => els.map(e => e.id).filter(Boolean));
check(order.indexOf('go-mine') >= 0 && order.indexOf('go-mine') < order.indexOf('go-progress'), `Mes chapitres juste avant Ma progression (${order.join(', ')})`);

// schémas du jour : A à dessiner (compte pour 2) passe avant B, moins en retard ; rien d'autre
const plan = (await saved(p)).ui.schemaDay;
check(plan.items.length === 1 && plan.items[0].id === scA.id && plan.items[0].mode === 'draw', `schémas du jour : ${JSON.stringify(plan.items)}`);
check((await p.textContent('#go-schemas-day')).includes('1 à dessiner'), 'case Schémas : 1 à dessiner');
await p.click('#go-schemas-day');
await p.click(`[data-sd="${scA.id}"]`);
await p.waitForSelector('#draw');
const bb = await p.locator('#draw').boundingBox();
await p.mouse.move(bb.x + 50, bb.y + 50); await p.mouse.down(); await p.mouse.move(bb.x + 150, bb.y + 120, { steps: 4 }); await p.mouse.up();
await p.click('#d-correct');
for (const cb of await p.$$('[data-k]')) await cb.check();
await p.click('#d-save');
st = await saved(p);
check(!!st.schemaDrawCards[scA.id] && new Date(st.schemaDrawCards[scA.id].due) > new Date(Date.now() + 864e5), 'dessin réussi : calendrier du dessin repoussé');
check(st.ui.schemaDay.items[0].done, 'schéma du jour marqué fait');
check((await p.textContent('#d-list')).includes('schémas du jour'), 'retour vers les schémas du jour');
await p.click('#d-list');
check((await p.textContent('#app')).includes('C’est tout pour aujourd’hui'), 'schémas du jour terminés');
await p.click('#btn-back');
check((await p.textContent('#go-schemas-day')).includes('fait'), 'case Schémas : fait');

// menu ☰
await p.click('#btn-menu');
const nMenu = await p.$$eval('.top-menu [data-m]', b => b.length);
check(nMenu === 6, 'menu : 6 entrées (avec Messages du professeur) : ' + nMenu);
const [dl] = await Promise.all([p.waitForEvent('download'), p.click('.top-menu [data-m="save"]')]);
check(dl.suggestedFilename().startsWith('flashcards-bcpst-sauvegarde'), 'menu : sauvegarde téléchargée');
await p.click('#btn-menu'); await p.click('.top-menu [data-m="settings"]');
check((await p.textContent('#title')) === 'Réglages', 'menu : Réglages');
await p.click('#btn-menu'); await p.click('.top-menu [data-m="install"]');
check((await p.textContent('#title')).includes('Installer'), 'menu : Installer');
await p.click('#btn-menu'); await p.mouse.click(30, 800);
check(await p.$('.top-menu') === null, 'menu fermé en touchant à côté');

// entraînement libre : chaque page a le lien Mes chapitres
const home = async () => { while (await p.isVisible('#btn-back')) await p.click('#btn-back'); };
for (const [btn, inner] of [['#go-libre', '#go-choose'], ['#go-methodes', '#go-methods'], ['#go-schemas', '[data-sc]']]) {
  await home();
  await p.click(btn);
  check(await p.$('#go-mine') !== null && await p.$(inner) !== null, `${btn} : lien Mes chapitres et ${inner}`);
  await p.click('#go-mine');
  check((await p.textContent('#title')) === 'Mes chapitres', `${btn} : Mes chapitres s’ouvre`);
}

// --- téléphone non installé : fenêtre d'installation d'abord, une seule fenêtre ---
const ph = await open(devices['iPhone 13'], old);
await ph.waitForSelector('.modal', { timeout: 3000 }).catch(() => {}); // les fenêtres attendent les messages du professeur (1,5 s au plus)
check(await ph.$('#ban-inst') !== null && await ph.$('#ban-back') === null, 'iPhone : fenêtre d’installation (pas les deux)');
await ph.click('#ban-inst-later');
check(await ph.$('.modal') === null, 'iPhone : Plus tard ferme la fenêtre');
check(await ph.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'iPhone : pas de défilement horizontal');

// --- sauvegarde récente (10 jours) : pas de fenêtre (tous les 14 jours) ---
const p3 = await open({ viewport: { width: 1100, height: 900 } }, { ...old, ui: { ...old.ui, lastBackup: iso(10) } });
check(await p3.$('.modal') === null, 'sauvegarde il y a 10 jours : pas de fenêtre');

console.log('erreurs :', errors);
await browser.close();
server.kill();
process.exit(fails || errors.length ? 1 : 0);
