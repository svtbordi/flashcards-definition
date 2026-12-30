// Test du triangle de signalement sur les schémas (modes Compléter et Dessiner), sur téléphone (iPhone 13 émulé).
// Usage : python tools/build_schemas.py source/schemas www/data/schemas.json && node tools/signalement_schemas_test.mjs [dossier www]
import { chromium, devices } from 'playwright';
import { spawn } from 'node:child_process';

const dir = process.argv[2] || 'www';
const PORT = 8793;
const URL = `http://localhost:${PORT}/`;
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--directory', dir], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
let fails = 0;
const check = (ok, msg) => { console.log(ok ? 'OK  ' : 'ÉCHEC', msg); if (!ok) fails += 1; };

const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
const ctx = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
const page = await ctx.newPage();
await page.addLocatorHandler(page.locator('#ban-inst-later'), l => l.click());
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('dialog', d => d.accept());
const sent = [];
await page.route('https://script.google.com/**', route => { sent.push(JSON.parse(route.request().postData())); route.fulfill({ body: 'ok' }); });

await page.goto(URL);
await page.click('#wel-add');
await page.click('[data-toggle="SV-I"]');
await page.check('input[data-code="SV-I-2"]');
await page.click('#mine-done');
await page.waitForSelector('#go-all');
await page.click('.disc button[data-disc="bio"]');
await page.click('#go-schemas');
await page.waitForSelector('[data-sc="neurone"]');

// 1. Compléter : triangle à côté du titre, même fenêtre que pour une définition
await page.click('[data-sc="neurone"]');
await page.waitForSelector('#plate svg');
check(await page.$('.sch-head .report-btn') !== null, 'Compléter : triangle de signalement présent');
const box = await page.locator('.sch-head .report-btn').boundingBox();
check(box && box.width >= 40 && box.x + box.width <= 390, `triangle visible et touchable (${box && Math.round(box.width)} px)`);
await page.screenshot({ path: '/tmp/sig-1-schema.png' });
await page.click('.sch-head .report-btn');
await page.waitForSelector('.report-box');
const title = (await page.textContent('#rep-title')).trim();
const types = await page.$$eval('.report-box .radio', ls => ls.map(l => l.textContent.trim()));
check(title === 'Signaler un problème', `titre de la fenêtre : « ${title} »`);
check(types.length === 3 && types.includes('Coquille (orthographe, formulation)') && types.includes('Autre') && types.includes('Erreur dans le schéma ou une légende'), `choix : ${types.join(' / ')}`);
check(/Schéma/.test(await page.textContent('.report-box .muted')), 'la fenêtre nomme le schéma');
await page.screenshot({ path: '/tmp/sig-2-fenetre.png' });
await page.check('input[name=rep-type][value=coquille]');
await page.fill('#rep-text', 'légende 3 mal orthographiée');
await page.click('#rep-send');
await page.waitForTimeout(500);
const a = sent[0] || {};
check(sent.length === 1, `signalement envoyé au tableur de suivi (${sent.length})`);
check(a.terme && a.id === 'neurone' && a.contexte === 'schéma (compléter)' && a.type === 'Coquille (orthographe, formulation)'
  && a.precision === 'légende 3 mal orthographiée' && /^1\. /.test(a.definition) && a.codes, `contenu : ${JSON.stringify(a).slice(0, 300)}`);
check(!/nom|email/i.test(Object.keys(a).join(',')), 'aucune donnée personnelle envoyée');

// 2. Dessiner : pas de triangle pendant le dessin, présent à la correction
await page.click('#sch-list');
await page.click('[data-mode="draw"]');
await page.click('[data-sc="neurone"]');
await page.waitForSelector('#draw');
check(await page.$('.sch-head .report-btn') === null, 'Dessiner : pas de triangle pendant le dessin (le schéma est caché)');
await page.click('#d-correct');
await page.waitForSelector('.draw-grid .plate svg');
check(await page.$('.sch-head .report-btn') !== null, 'Dessiner : triangle présent à la correction');
await page.click('.sch-head .report-btn');
await page.check('input[name=rep-type][value=definition]');
await page.click('#rep-send');
await page.waitForTimeout(500);
const b = sent[1] || {};
check(b.contexte === 'schéma (dessin)' && b.type === 'Erreur dans le schéma ou une légende', `signalement depuis le dessin : ${b.contexte} / ${b.type}`);
await page.screenshot({ path: '/tmp/sig-3-dessin.png' });

// 3. Flashcards : texte inchangé
await page.goto(URL);
await page.waitForSelector('#go-all');
await page.click('#go-all');
if (await page.$('#step-go')) await page.click('#step-go');
await page.click('#reveal');
await page.click('.flash .report-btn');
const t2 = await page.$$eval('.report-box .radio', ls => ls.map(l => l.textContent.trim()));
check(t2.includes('Erreur dans la définition') && /Définition de/.test(await page.textContent('.report-box .muted')), 'flashcards : texte inchangé');

check(!errors.length, `aucune erreur JavaScript ${errors.join(' | ')}`);
await browser.close();
server.kill();
console.log(fails ? `${fails} échec(s)` : 'Tout est bon.');
process.exit(fails ? 1 : 0);
