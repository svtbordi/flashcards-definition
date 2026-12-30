// Test de la légende tapée au clavier (mode « Compléter » des schémas), sur téléphone (iPhone 13 émulé).
// Usage : python tools/build_schemas.py source/schemas www/data/schemas.json && node tools/saisie_schemas_test.mjs [dossier www]
import { chromium, devices } from 'playwright';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const dir = process.argv[2] || 'www';
const PORT = 8793;
const URL = `http://localhost:${PORT}/`;
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--directory', dir], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
let fails = 0;
const check = (ok, msg) => { console.log(ok ? 'OK  ' : 'ÉCHEC', msg); if (!ok) fails += 1; };
const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem('fc-bcpst-v1')));

// 1. Correction tolérante (fonction pure)
const QCM = createRequire(import.meta.url)('../www/qcm.js');
const m = (a, t, acc = [], oth = []) => QCM.matchLabel(a, t, acc, oth).ok;
check(m('dendrite', 'Dendrites') && m('DENDRITES', 'Dendrites'), 'pluriel et majuscules ignorés');
check(m('hyperpolarization', 'Hyperpolarisation', [], ['Dépolarisation', 'Repolarisation']), 'une faute de frappe acceptée');
check(!m('depolarisation', 'Repolarisation', [], ['Dépolarisation']), 'une autre légende du schéma reste fausse');
check(!m('macronucleus', 'Micronucléus', [], ['Macronucléus']) && !m('mocronucleus', 'Micronucléus', [], ['Macronucléus']), 'faute aussi proche d’une autre légende : fausse');
check(!m('forme r', 'Forme T', [], ['Forme R']) && !m('mohi', 'Moho'), 'mots courts : aucune faute tolérée');
check(m('Recepteur beta 1 adrenergique', 'Récepteur β1-adrénergique') && m('canal Ca2+ voltage dependant', 'Canal Ca²⁺ voltage-dépendant'), 'β → beta, ²⁺ → 2+');
check(m('augmentation du debit cardiaque', '↗ Débit cardiaque') && m('hausse débit cardiaque', '↗ Débit cardiaque'), '↗ → augmentation / hausse');
check(m('pneumocyte 2', 'Pneumocyte II', [], ['Pneumocyte I']) && !m('pneumocyte 1', 'Pneumocyte II', [], ['Pneumocyte I']), 'II → 2');
check(m('REG', 'Réticulum endoplasmique granuleux', ['REG']) && !m('REG', 'Réticulum endoplasmique granuleux'), 'réponses acceptées du catalogue');

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const ctx = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
const page = await ctx.newPage();
await page.addLocatorHandler(page.locator('#ban-inst-later'), l => l.click());
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('dialog', d => d.accept());

await page.goto(URL);
await page.click('#wel-add');
await page.click('[data-toggle="SV-I"]');
await page.check('input[data-code="SV-I-2"]');
await page.click('#mine-done');
await page.waitForSelector('#go-schemas');
await page.click('#go-schemas');
await page.waitForSelector('[data-sc="neurone"]');

// 2. Première fois : propositions pour toutes les légendes
await page.click('[data-sc="neurone"]');
await page.waitForSelector('#plate svg');
const answers = await page.evaluate(() => Object.fromEntries(schemaRun.rows.map(r => [r.l.n, r.l.terme])));
check(await page.evaluate(() => schemaRun.rows.every(r => !r.typed)), 'première fois : aucune légende à taper');
for (let k = 1; k <= 7; k++) {
  await page.click(`.sch-row[data-n="${k}"]`);
  await page.click(`.sheet-opts button:text-is("${answers[k]}")`);
}
await page.click('#sch-list');

// 3. Deuxième fois : légendes à taper
await page.click('[data-sc="neurone"]');
await page.waitForSelector('#plate svg');
check(await page.evaluate(() => schemaRun.rows.every(r => r.typed)), 'légendes réussies : toutes à taper');
const type = async (k, txt) => { await page.click(`.sch-row[data-n="${k}"]`); await page.fill('#ty-input', txt); await page.click('#ty-form button[type="submit"]'); };
await page.click('.sch-row[data-n="1"]');
check(await page.$('.sheet.top #ty-input') !== null && await page.evaluate(() => document.activeElement.id) === 'ty-input', 'fenêtre de saisie en haut, champ actif');
await page.screenshot({ path: '/tmp/t1-saisie.png' });
await page.fill('#ty-input', 'dendrite');
await page.click('#ty-form button[type="submit"]');
check(await page.$('.sch-row.ok[data-n="1"]') !== null && !(await page.$('.sheet')), 'n° 1 « dendrite » : juste, fenêtre fermée');
await type(2, 'corps celulaire');
check(/vous aviez écrit « corps celulaire »/.test(await page.textContent('.sch-row[data-n="2"]')), 'n° 2 faute de frappe : juste, orthographe rappelée');
// n° 3 : réponse non reconnue, puis « J'avais juste »
await type(3, 'noyau cellulaire');
check(await page.$('.sheet .feedback.ko') !== null && await page.$('#ty-reveal') !== null, 'n° 3 non reconnu : message et « Voir la réponse »');
await page.screenshot({ path: '/tmp/t2-ko.png' });
await page.click('#ty-reveal');
check((await page.textContent('.sheet .feedback')).includes(answers[3]), 'réponse attendue affichée');
await page.screenshot({ path: '/tmp/t3-reponse.png' });
await page.click('#ty-right');
// n° 4 : propositions
await page.click('.sch-row[data-n="4"]');
await page.click('#ty-props');
await page.click(`.sheet-opts button:text-is("${answers[4]}")`);
check(/avec les propositions/.test(await page.textContent('.sch-row[data-n="4"]')), 'n° 4 : trouvée avec les propositions');
// n° 5 : faux puis « Je m'étais trompé·e »
await type(5, 'dendrite');
await page.click('#ty-reveal');
await page.click('#ty-wrong');
check(/réponse vue/.test(await page.textContent('.sch-row[data-n="5"]')), 'n° 5 : réponse vue');
await type(6, answers[6]);
await type(7, 'cone d implantation');
const score = (await page.textContent('.card.center .big')).trim();
check(score === '6 / 7 du premier coup', `score : « ${score} »`);
check(/dont 1 légende trouvée avec les propositions/.test(await page.textContent('.card.center')), 'mention des propositions dans le bilan');
await page.screenshot({ path: '/tmp/t4-fini.png', fullPage: true });

const st = await saved(page);
const id = k => `neurone#${answers[k].toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')}`;
const second = st.schemaLog.slice(7);
check(second.length === 7, `deuxième séance : 7 réponses notées (${second.length})`);
const e3 = second.find(x => x.id === id(3)), e4 = second.find(x => x.id === id(4)), e5 = second.find(x => x.id === id(5));
check(e3 && e3.ok === 1 && e3.auto === 1, 'n° 3 « J’avais juste » : noté juste (auto)');
check(e4 && e4.ok === 1 && e4.tape === 0, 'n° 4 propositions : noté juste, non tapé');
check(e5 && e5.ok === 0, 'n° 5 : noté raté');
const c4 = st.schemaCards[id(4)], c6 = st.schemaCards[id(6)];
check(new Date(c4.due) <= new Date(c6.due), `propositions : revient au plus tard en même temps qu’une réponse tapée (${c4.due} / ${c6.due})`);

check(!errors.length, `aucune erreur JavaScript${errors.length ? ' : ' + errors.join(' | ') : ''}`);
await browser.close();
server.kill();
console.log(fails ? `${fails} échec(s)` : 'Tous les tests passent');
process.exit(fails ? 1 : 0);
