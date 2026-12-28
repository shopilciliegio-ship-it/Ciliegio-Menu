// promuovi-settimana.js — pubblicazione automatica settimanale (domenica sera).
//
// Fa in automatico quello che Luca fa a mano col bat dopo aver generato i JPG in
// "bozza prossima settimana" dall'app: sposta le immagini da immagini-sito-prossima/
// (dove non le legge nessuno) a immagini-sito/ (letta da pubblica-stories.js e dal
// sito ilciliegio.com), che il sito (Playnet) e le stories leggono direttamente da GitHub. Niente piu' Passweb (spento 9/12/26).
//
// Gira SOLO se Luca ha cliccato "Segna come pronta" nell'app (manifest
// immagini-sito-prossima/settimana.json con pronta:true) — altrimenti esce senza
// fare nulla (nessun errore, è la situazione normale nei giorni in cui non c'è
// niente da promuovere). Lanciato dal workflow promuovi-menu-settimana.yml, di
// domenica sera Europe/Rome (timer Cloudflare, vedi timer-cloudflare/).
//
// Sicurezza: la data "settimana" nel manifest deve combaciare col lunedì che sta per
// arrivare — un manifest vecchio/sbagliato non viene mai promosso, fallisce e basta.

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = __dirname;
const STAGING_DIR = path.join(ROOT, 'immagini-sito-prossima');
const LIVE_DIR = path.join(ROOT, 'immagini-sito');
const MANIFEST_PATH = path.join(STAGING_DIR, 'settimana.json');
const HTML_PATH = path.join(ROOT, 'Ciliegio-Menu.html');
const CREDS_PATH = path.join(ROOT, 'passweb-credentials.json');
const AUTH_PATH = path.join(ROOT, 'passweb-auth.json');

const CANONICAL_NUMS = ['02','03','04','05','06','07','08','09','10','11','12','13','14','15'];

function log(msg) { console.log(msg); }
function fail(msg) { console.error('ERRORE: ' + msg); process.exitCode = 1; throw new Error(msg); }

function prossimoLunediRoma() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short'
  }).formatToParts(new Date());
  const map = {}; parts.forEach(p => map[p.type] = p.value);
  const dowMap = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 0 };
  const dow = dowMap[map.weekday];
  const oggi = new Date(`${map.year}-${map.month}-${map.day}T00:00:00Z`);
  const diffToNextMonday = dow === 0 ? 1 : (dow === 1 ? 0 : 8 - dow);
  return new Date(oggi.getTime() + diffToNextMonday * 86400000).toISOString().slice(0, 10);
}

const AVVISO_STORIES = '\n\n⛔ ATTENZIONE: finché il menù non è pubblicato, lunedì mattina le stories del menù (9:30) NON partono — sono bloccate di proposito perché mostrerebbero i menù della settimana scorsa. Sistema e rilancia questo workflow da GitHub (Actions → Run workflow), poi rilancia le stories.';

async function inviaEmail(oggetto, testo) {
  if (oggetto.includes('NON eseguita')) testo += AVVISO_STORIES;
  const key = process.env.BREVO_API_KEY;
  if (!key) { log('(BREVO_API_KEY non impostata, salto email di notifica)'); return; }
  try {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': key, 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({
        sender: { email: 'luca@sienawine.it', name: 'Il Ciliegio — Automazione Menù' },
        to: [{ email: 'luca@ilciliegio.com' }],
        subject: oggetto,
        textContent: testo
      })
    });
    if (!res.ok) log(`⚠️ Invio email fallito: HTTP ${res.status} ${await res.text()}`);
    else log('📧 Email di notifica inviata.');
  } catch (e) { log(`⚠️ Invio email fallito: ${e.message}`); }
}

function bumpVersione() {
  const html = fs.readFileSync(HTML_PATH, 'utf8');
  const m = html.match(/font-family:'Cinzel',serif">v(\d+)<\/div>/);
  if (!m) return;
  const next = parseInt(m[1], 10) + 1;
  fs.writeFileSync(HTML_PATH, html.replace(`>v${m[1]}<`, `>v${next}<`), 'utf8');
  log(`Versione app aggiornata a v${next}.`);
}

function gitRun(cmd) {
  execSync(cmd, { cwd: ROOT, stdio: 'inherit' });
}

async function main() {
  if (process.env.SOLO_SITO === '1') { log('Modalita solo_sito non piu\' necessaria: il sito legge da GitHub. Nessuna azione.'); return; }
  let manifest;
  {
  if (!fs.existsSync(MANIFEST_PATH)) {
    log('Nessuna bozza in attesa (manca immagini-sito-prossima/settimana.json) — nessuna azione.');
    return;
  }
  manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  if (!manifest.pronta) {
    log(`Bozza presente per la settimana ${manifest.settimana} ma NON segnata "pronta" — nessuna azione. (Segnala nell'app, modal "Genera JPG per Sito".)`);
    return;
  }

  const lunedi = prossimoLunediRoma();
  if (manifest.settimana !== lunedi) {
    await inviaEmail(
      '⚠️ Pubblicazione automatica menù NON eseguita',
      `La bozza pronta in immagini-sito-prossima/ è per la settimana del ${manifest.settimana}, ma il prossimo lunedì è il ${lunedi}.\n\nPer sicurezza non ho promosso nulla — la bozza potrebbe essere vecchia o sbagliata. Controlla l'app e rigenera/segna pronta la bozza corretta.`
    );
    fail(`la bozza è per la settimana ${manifest.settimana}, ma il prossimo lunedì è ${lunedi} — non promuovo per sicurezza.`);
  }

  const mancanti = [];
  for (const num of CANONICAL_NUMS) {
    const files = fs.readdirSync(STAGING_DIR);
    if (!files.some(f => f.startsWith(num + '-') && f.endsWith('.jpg') && !f.includes('-en'))) mancanti.push(`${num} (IT)`);
    if (!files.some(f => f.startsWith(num + '-') && f.endsWith('-en.jpg'))) mancanti.push(`${num} (EN)`);
  }
  if (mancanti.length) {
    await inviaEmail(
      '⚠️ Pubblicazione automatica menù NON eseguita',
      `La bozza per la settimana del ${manifest.settimana} è incompleta, mancano: ${mancanti.join(', ')}.\n\nNon ho promosso nulla. Rigenera i JPG mancanti dall'app e segna di nuovo "pronta".`
    );
    fail(`bozza incompleta, mancano: ${mancanti.join(', ')}`);
  }

  log(`Promuovo la bozza della settimana ${manifest.settimana} (${manifest.chiavi.length} menù) da immagini-sito-prossima/ a immagini-sito/…`);
  fs.mkdirSync(LIVE_DIR, { recursive: true });
  const stagedFiles = fs.readdirSync(STAGING_DIR).filter(f => f.endsWith('.jpg'));
  for (const f of stagedFiles) {
    fs.copyFileSync(path.join(STAGING_DIR, f), path.join(LIVE_DIR, f));
    fs.unlinkSync(path.join(STAGING_DIR, f));
  }
  fs.unlinkSync(MANIFEST_PATH);
  fs.writeFileSync(path.join(LIVE_DIR, 'pubblicato.json'), JSON.stringify({ settimana: manifest.settimana, il: new Date().toISOString() }));
  bumpVersione();

  gitRun('git config user.name "ciliegio-menu-bot"');
  gitRun('git config user.email "actions@users.noreply.github.com"');
  gitRun('git add -- immagini-sito immagini-sito-prossima Ciliegio-Menu.html');
  gitRun(`git commit -m "Pubblicazione automatica settimana ${manifest.settimana}: bozza -> immagini-sito/"`);
  gitRun('git push');
  log('✅ immagini-sito/ aggiornata e pubblicata su GitHub (le stories la leggono da qui).');
  }

  // Dal 9/12/26 il sito (www.ilciliegio.com su Playnet) legge i JPG direttamente da GitHub
  // (immagini-sito/): niente piu' caricamento su Passweb, che e' stato spento.
  await inviaEmail(
    '✅ Menù della settimana pubblicato automaticamente',
    `Settimana del ${manifest.settimana} pubblicata su GitHub (immagini-sito/): le stories e il sito ilciliegio.com leggono da li' (${manifest.chiavi ? manifest.chiavi.length : 'tutti i'} menù).`
  );
  log('✅ Tutto fatto: immagini-sito/ aggiornata su GitHub (sito e stories la leggono da qui).');
}

main().catch(async err => {
  console.error('❌ Errore:', err.message);
  process.exitCode = 1;
  try {
    await inviaEmail('❌ Menù della settimana: pubblicazione NON riuscita', `Errore: ${err.message}

Se nel log compare "Promuovo la bozza", immagini-sito/ su GitHub e' gia' aggiornata (sito e stories leggono da li'). Controlla il log del workflow.`);
  } catch (e) {}
});
