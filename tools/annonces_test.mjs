// Test des nouveautés depuis la dernière visite et des messages de l'enseignant aux élèves :
// script du tableur (publication, lecture, retrait, date de fin), affichage unique dans l'application, bouton
// « Ajouter ce chapitre », relecture dans le menu ☰, publication depuis la page enseignant.
// Usage : python tools/build_schemas.py source/schemas www/data/schemas.json && node tools/annonces_test.mjs [dossier www] [dossier captures]
import { chromium, devices } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'fs';
import vm from 'vm';

const dir = process.argv[2] || 'www';
const out = process.argv[3] || '/tmp';
const PORT = 8794;
const URL = `http://localhost:${PORT}/`;
const SCRIPT = 'https://script.google.com/macros/s/test/exec';
let fails = 0;
const check = (ok, msg) => { console.log(ok ? 'OK  ' : 'ÉCHEC', msg); if (!ok) fails += 1; };

/* ---------- Script du tableur, avec un faux Google Sheets ---------- */
const sheets = {};
function sheet() {
  const rows = [];
  return {
    rows,
    appendRow: r => rows.push(r.slice()), setFrozenRows() {}, getLastRow: () => rows.length,
    getLastColumn: () => Math.max(0, ...rows.map(r => r.length)),
    getRange(a, c, nr = 1, nc = 1) {
      const range = {
        setFontWeight() { return range; }, insertCheckboxes() { return range; }, check() { rows[a - 1][c - 1] = true; return range; },
        getValues: () => rows.slice(a - 1, a - 1 + nr).map(r => Array.from({ length: nc }, (_, k) => (r[c - 1 + k] === undefined ? '' : r[c - 1 + k]))),
        setValues: v => { rows[a - 1] = v[0].slice(); }, setValue: v => { rows[a - 1][c - 1] = v; }, setBackground() {},
      };
      return range;
    },
  };
}
let cache = {};
let tick = 0;
const ctx = {
  SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = sheet()), getUrl: () => '' }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty() {}, setProperty() {} }) },
  CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
  Utilities: { formatDate: () => `20261230-2200${String(tick++).padStart(2, '0')}`, sleep() {} },
  ContentService: { createTextOutput: t => ({ t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  Session: {}, MailApp: {},
};
const gs = fs.readFileSync(new globalThis.URL('./signalement.gs', import.meta.url), 'utf8').replace("const CLE_ENSEIGNANT = '';", "const CLE_ENSEIGNANT = 'phrase de test';");
vm.createContext(ctx);
vm.runInContext(gs + '\nthis.doPost = doPost; this.doGet = doGet;', ctx);
const post = o => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(o) } }).t);
const lire = () => JSON.parse(ctx.doGet({ parameter: { annonces: '1' } }).t).annonces;

check(post({ nature: 'annonce', cle: 'mauvaise', texte: 'x' }).erreur, 'script : publication refusée avec une mauvaise clé');
check(!sheets.Annonces, 'script : rien écrit avec une mauvaise clé');
check(post({ nature: 'annonce', cle: 'phrase de test', texte: '  ' }).erreur, 'script : message vide refusé');
const a1 = post({ nature: 'annonce', cle: 'phrase de test', titre: 'Vieux', texte: 'Périmé', fin: '2020-01-01' });
const a2 = post({ nature: 'annonce', cle: 'phrase de test', titre: '=Vrai-faux', texte: 'Le vrai-faux arrive.\nEssayez-le.', chapitre: 'SV-K-1', fin: '2099-01-01' });
check(a1.ok && a2.ok && a1.id !== a2.id, 'script : deux messages publiés');
check(sheets.Annonces.rows[0][0] === 'Id' && sheets.Annonces.rows[2][2] === "'=Vrai-faux" && sheets.Annonces.rows[2][6] === true, 'script : ligne rangée, formule neutralisée, case Active cochée');
let l = lire();
check(l.length === 1 && l[0].id === a2.id && l[0].chapitre === 'SV-K-1', 'script : le message périmé n’est pas lu ' + JSON.stringify(l.map(x => x.titre)));
check(!JSON.stringify(l).includes('phrase de test'), 'script : la clé n’est pas renvoyée');
sheets.Annonces.rows[2][6] = false; // décoché à la main : pris en compte à l'expiration du cache
check(lire().length === 1, 'script : lecture servie par le cache (10 min)');
cache = {};
check(lire().length === 0, 'script : message décoché retiré');
sheets.Annonces.rows[2][6] = true; cache = {};
check(post({ nature: 'annonce-retrait', cle: 'phrase de test', id: a2.id }).ok && lire().length === 0, 'script : retrait (cache vidé aussitôt)');
sheets.Annonces.rows[2][6] = true; cache = {};

/* ---------- Application de l'élève ---------- */
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--directory', dir], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const browser = await chromium.launch(fs.existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium' } : {});
const errors = [];
const KEY = 'fc-bcpst-v1';
const iso = d => new Date(Date.now() - d * 864e5).toISOString();
const defs = (await (await fetch(URL + 'data/definitions.json')).json()).cards;
const schemas = (await (await fetch(URL + 'data/schemas.json')).json()).schemas;
const old = {
  cards: {}, log: [{ t: iso(3), id: 'x', r: 3 }], days: {}, settings: {}, selection: [], picked: [],
  mesChapitres: ['SV-C-1', '@methodes'], ui: { installLater: '', backupLater: '', lastBackup: iso(1), restoreSeen: true },
};
let gets = 0;
async function open(store, seen, viewport = devices['iPhone 13']) {
  const c = await browser.newContext({ ...viewport, serviceWorkers: 'block' });
  await c.addInitScript(([k, v, s]) => {
    if (sessionStorage.getItem('init')) return;
    sessionStorage.setItem('init', '1');
    localStorage.setItem(k, v);
    if (s) localStorage.setItem('fc-bcpst-vus', s);
  }, [KEY, JSON.stringify(store), seen ? JSON.stringify(seen) : '']);
  const page = await c.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/config.json', r => r.fulfill({ headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify({ signalement: SCRIPT, suivi: true }) }));
  await page.route('https://script.google.com/**', r => {
    const req = r.request();
    if (req.method() === 'POST') return r.fulfill({ headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: ctx.doPost({ postData: { contents: req.postData() } }).t });
    gets += 1;
    const u = new globalThis.URL(req.url());
    r.fulfill({ headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: ctx.doGet({ parameter: Object.fromEntries(u.searchParams) }).t });
  });
  await page.goto(URL);
  await page.waitForSelector('#app .tiles, #app h2');
  return page;
}
const saved = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);

// 1. première ouverture de cette version : pas de nouveautés (rien à comparer), le message s'affiche
let p = await open(old, null);
await p.waitForSelector('#ban-annonce', { timeout: 5000 }).catch(() => {});
check(await p.$('#ban-news') === null, 'élève : pas de fenêtre de nouveautés à la première ouverture');
check(await p.$('#ban-annonce') !== null, 'élève : le message du professeur s’affiche');
const txt = await p.textContent('#ban-annonce');
check(txt.includes('Le vrai-faux arrive.') && !txt.includes('Périmé'), 'élève : texte du message, sans le message périmé');
check((await p.innerHTML('#ban-annonce')).includes('Le vrai-faux arrive.<br>Essayez-le.'), 'élève : retour à la ligne conservé');
check(await p.$('#ban-annonce .add-chap') !== null, 'élève : bouton « Ajouter ce chapitre »');
await p.screenshot({ path: `${out}/annonce-eleve.png` });
await p.click('#ban-annonce .add-chap');
let st = await saved(p);
check(st.mesChapitres.includes('SV-K-1') && st.mesChapitres.includes('SV-C-1'), 'élève : chapitre ajouté à Mes chapitres ' + JSON.stringify(st.mesChapitres));
check((await p.textContent('#ban-annonce')).includes('ajouté à vos chapitres'), 'élève : confirmation de l’ajout');
await p.click('#annonce-ok');
check(await p.$('.modal') === null, 'élève : « J’ai lu » ferme la fenêtre');
check(st.ui.annoncesVues.includes(a2.id), 'élève : message marqué comme vu');
await p.reload(); await p.waitForSelector('.tiles'); await p.waitForTimeout(600);
check(await p.$('#ban-annonce') === null, 'élève : le message ne revient pas à l’ouverture suivante');
check(await p.$('#ban-inst') !== null, 'élève : la fenêtre d’installation (iPhone) vient ensuite');
await p.click('#ban-inst-later');
// menu ☰ : relire
await p.click('#btn-menu');
await p.click('[data-m="annonces"]');
check((await p.textContent('#ban-annonce')).includes('Le vrai-faux arrive.') && (await p.textContent('#ban-annonce')).includes('déjà dans vos chapitres'), 'élève : message relisible dans le menu, chapitre déjà ajouté');
await p.click('#annonce-ok');
await p.context().close();

// 2. nouveautés : 3 définitions et 2 schémas absents de la visite précédente
const removedDefs = [defs.find(c => c.codes.some(x => x.startsWith('SV-C-1'))), ...defs.filter(c => c.codes.some(x => x.startsWith('ST-'))).slice(0, 2)];
const removedSch = schemas.slice(-2);
const seen = { defs: defs.filter(c => !removedDefs.includes(c)).map(c => c.id), schemas: schemas.filter(s => !removedSch.includes(s)).map(s => s.id) };
const noAnn = { ...old, ui: { ...old.ui, annoncesVues: [a2.id] } };
p = await open(noAnn, seen);
await p.waitForSelector('#ban-news', { timeout: 5000 }).catch(() => {});
const news = await p.$('#ban-news') ? await p.textContent('#ban-news') : '';
check(news.includes('2 nouveaux schémas') && removedSch.every(s => news.includes(s.titre)), 'élève : nouveaux schémas avec leurs titres');
check(news.includes('3 nouvelles définitions') && news.includes('dont 1 dans vos chapitres'), 'élève : nouvelles définitions, dont celles de mes chapitres : ' + news.slice(0, 300));
check(news.includes('Hors de vos chapitres'), 'élève : chapitres hors de ma liste signalés');
await p.screenshot({ path: `${out}/nouveautes-eleve.png` });
await p.click('#news-schemas');
check(await p.$('.modal') === null && await p.$('#app h2, #app .card') !== null, 'élève : « Voir les schémas » ouvre la page des schémas');
const vus = await p.evaluate(() => JSON.parse(localStorage.getItem('fc-bcpst-vus')));
check(vus.defs.length === defs.length && vus.schemas.length === schemas.length, 'élève : visite enregistrée');
await p.goto(URL); await p.waitForSelector('.tiles'); await p.waitForTimeout(600);
check(await p.$('#ban-news') === null, 'élève : les nouveautés ne reviennent pas');
await p.context().close();

// 3. une fenêtre au plus par ouverture : message d'abord, nouveautés à l'ouverture suivante
p = await open({ ...old, ui: { ...old.ui, annoncesVues: [] } }, seen);
await p.waitForSelector('#ban-annonce', { timeout: 5000 }).catch(() => {});
check(await p.$('#ban-annonce') !== null && await p.$('#ban-news') === null, 'élève : message avant les nouveautés');
await p.click('#annonce-ok');
await p.reload(); await p.waitForSelector('.tiles');
check(await p.$('#ban-news') !== null, 'élève : nouveautés à l’ouverture suivante');
await p.context().close();

// 4. hors connexion ou script ancien : aucune erreur
const c4 = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
const p4 = await c4.newPage();
p4.on('pageerror', e => errors.push(e.message));
await c4.addInitScript(([k, v]) => { if (!localStorage.getItem(k)) localStorage.setItem(k, v); }, [KEY, JSON.stringify(old)]);
await p4.route('**/config.json', r => r.fulfill({ headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify({ signalement: SCRIPT }) }));
await p4.route('https://script.google.com/**', r => r.fulfill({ headers: { 'access-control-allow-origin': '*' }, body: 'Essai réussi' }));
await p4.goto(URL); await p4.waitForSelector('.tiles'); await p4.waitForTimeout(500);
check(await p4.$('#ban-annonce') === null, 'élève : script pas encore mis à jour, rien ne s’affiche');
await c4.close();

/* ---------- Page enseignant ---------- */
const cp = await browser.newContext({ viewport: { width: 1100, height: 900 } });
const prof = await cp.newPage();
prof.on('pageerror', e => errors.push(e.message));
await prof.route('**/config.json', r => r.fulfill({ headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify({ signalement: SCRIPT }) }));
await prof.route('https://script.google.com/**', r => {
  const req = r.request();
  if (req.method() === 'POST') return r.fulfill({ headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: ctx.doPost({ postData: { contents: req.postData() } }).t });
  const u = new globalThis.URL(req.url());
  r.fulfill({ headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: ctx.doGet({ parameter: Object.fromEntries(u.searchParams) }).t });
});
await prof.goto(URL + 'prof.html');
await prof.waitForFunction(() => document.querySelectorAll('#an-chap option').length > 10);
await prof.fill('#an-texte', 'SV-K-1 est terminé.');
await prof.click('#an-send');
await prof.waitForFunction(() => !document.getElementById('toast').hidden);
check((await prof.textContent('#toast')).includes('clé'), 'prof : clé demandée avant de publier');
await prof.fill('#cle', 'phrase de test');
await prof.fill('#an-titre', 'Nouveau chapitre');
await prof.selectOption('#an-chap', 'SV-K-1');
await prof.click('#an-send');
await prof.waitForFunction(() => document.getElementById('toast').textContent.includes('publié'));
const last = sheets.Annonces.rows[sheets.Annonces.rows.length - 1];
check(last[2] === 'Nouveau chapitre' && last[3] === 'SV-K-1 est terminé.' && last[4] === 'SV-K-1' && last[6] === true, 'prof : message publié dans l’onglet Annonces ' + JSON.stringify(last.slice(2, 5)));
await prof.waitForSelector('#an-list .an-del');
check((await prof.textContent('#an-list')).includes('Nouveau chapitre'), 'prof : messages en cours affichés');
await prof.screenshot({ path: `${out}/annonce-prof.png`, fullPage: false, clip: await (await prof.$('#annonces')).boundingBox() });
const n = (await prof.$$('#an-list .an-del')).length;
await prof.click('#an-list .an-del');
await prof.waitForFunction(k => document.querySelectorAll('#an-list .an-del').length === k - 1, n);
check(last[6] === false || sheets.Annonces.rows[sheets.Annonces.rows.length - 1][6] === false, 'prof : « Retirer » décoche le message');
await cp.close();

check(!errors.length, 'aucune erreur JavaScript ' + errors.join(' | '));
await browser.close();
server.kill();
console.log(fails ? `${fails} échec(s)` : 'Tout est bon.');
process.exit(fails ? 1 : 0);
