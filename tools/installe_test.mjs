// Installer l'application et le rappel quotidien : rangés dans le menu ☰ (déc. 2026), qui indique s'ils sont faits.
// Bouton « Lexique » dans l'en-tête, plus de bouton Lexique sur l'accueil.
import { chromium, devices } from 'playwright';

const base = process.env.BASE_URL || 'http://localhost:8765';
const out = process.argv[2] || '/tmp';
const browser = await chromium.launch();
const errors = [];
const check = (label, ok) => { console.log(ok ? 'OK   ' : 'ÉCHEC', label); if (!ok) errors.push(label); };
// textes des deux entrées « Installer » et « Rappel » du menu, puis fermeture du menu
const menu = async p => {
  await p.click('#btn-menu');
  const t = await p.$$eval('.top-menu [data-m="install"]', b => b.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
  await p.mouse.click(10, 500);
  return t;
};
const noPopup = async p => { if (await p.$('#ban-inst-later')) await p.click('#ban-inst-later'); };

// navigateur : pas installée
let ctx = await browser.newContext({ ...devices['iPhone 13'] });
let p = await ctx.newPage();
p.on('pageerror', e => errors.push(e.message));
await p.goto(`${base}/`);
await p.waitForSelector('#go-all');
check('en-tête : « Déf. » cliquable', (await p.textContent('#btn-lexicon')).includes('Déf.'));
check('plus de bouton Lexique sur l’accueil', !(await p.$('#go-lexicon')));
check('plus de bouton Installer sur l’accueil', !(await p.$('#go-install')));
await p.screenshot({ path: `${out}/inst-1-entete.png`, clip: { x: 0, y: 0, width: 390, height: 120 } });
let m = await menu(p);
check('navigateur : ' + m.join(' | '), m[0].includes('sur l’écran d’accueil') && m[1].includes('dans le calendrier'));
await p.click('#btn-lexicon');
check('le bouton ouvre le lexique', !!(await p.$('#lex-q')));
await ctx.close();

// application installée (ouverte par son icône)
ctx = await browser.newContext({ ...devices['iPhone 13'] });
await ctx.addInitScript(() => Object.defineProperty(navigator, 'standalone', { get: () => true }));
p = await ctx.newPage();
p.on('pageerror', e => errors.push(e.message));
await p.goto(`${base}/`);
await p.waitForSelector('#go-all');
await noPopup(p);
m = await menu(p);
check('installée, sans rappel : ' + m.join(' | '), m[0].includes('déjà installée') && m[1].includes('dans le calendrier'));
await p.click('#btn-menu');
await p.click('.top-menu [data-m="install"] >> nth=1');
await p.click('#ics-done');
await p.click('#btn-back');
await p.waitForSelector('#go-all');
m = await menu(p);
check('installée + rappel déjà présent : ' + m[1], m[1].includes('déjà ajouté'));
await p.click('#btn-menu');
await p.click('.top-menu [data-m="settings"]');
await p.click('#install-page');
check('page d’installation accessible depuis les réglages', (await p.textContent('#app')).includes('Rappel déjà ajouté'));
await p.screenshot({ path: `${out}/inst-2-page.png` });
// téléchargement du rappel : compte aussi
await p.evaluate(() => { const s = JSON.parse(localStorage.getItem('fc-bcpst-v1')); delete s.ui.reminderAdded; localStorage.setItem('fc-bcpst-v1', JSON.stringify(s)); });
await p.goto(`${base}/`);
await p.waitForSelector('#go-all');
await p.click('#btn-menu');
await p.click('.top-menu [data-m="install"] >> nth=1');
const dl = p.waitForEvent('download').catch(() => null);
await p.click('#ics');
await dl;
await p.click('#btn-back');
await p.waitForSelector('#go-all');
m = await menu(p);
check('installée + rappel téléchargé : ' + m[1], m[1].includes('déjà ajouté'));
console.log('erreurs :', errors);
await browser.close();
if (errors.length) process.exit(1);
