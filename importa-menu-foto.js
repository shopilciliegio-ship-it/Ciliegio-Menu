// Legge le foto dell'agenda di Marco in "Menù Settimana\", le manda a Claude
// (stesso lavoro di lettura/abbinamento che farebbe Claude Code in chat) e
// scrive il risultato in DB.importPending dentro menu-data.json.
// Dopo aver lanciato questo script, apri Ciliegio-Menu.html e clicca
// "📥 Importa Menù Settimana" per rivedere/confermare le bozze.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const Anthropic = require('@anthropic-ai/sdk');

const ROOT = __dirname;
const FOTO_DIR = path.join(ROOT, 'Menù Settimana');
const MENU_DATA_PATH = path.join(ROOT, 'menu-data.json');
const HTML_PATH = path.join(ROOT, 'Ciliegio-Menu.html');
const KEY_PATH = path.join(ROOT, 'claude-api-key.json');

const MODEL = 'claude-sonnet-5';
const PORTATE = ['antipasto', 'primo', 'secondo', 'contorno', 'dolce'];
const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

function fail(msg) { console.error('ERRORE: ' + msg); process.exit(1); }

if (!fs.existsSync(KEY_PATH)) fail(`manca ${KEY_PATH} — creane uno con {"apiKey":"sk-ant-..."}`);
const { apiKey } = JSON.parse(fs.readFileSync(KEY_PATH, 'utf8'));
if (!apiKey || apiKey.includes('INCOLLA_QUI')) fail('claude-api-key.json non contiene una chiave valida');

if (!fs.existsSync(FOTO_DIR)) fail(`cartella non trovata: ${FOTO_DIR}`);
const files = fs.readdirSync(FOTO_DIR, { withFileTypes: true })
  .filter(e => e.isFile())
  .map(e => e.name)
  .filter(n => MIME[path.extname(n).toLowerCase()]);

if (!files.length) fail(`nessuna foto trovata direttamente in "${FOTO_DIR}" (le foto vanno lì, non in sottocartelle)`);

console.log(`Trovate ${files.length} foto:`);
files.forEach(f => console.log('  - ' + f));

const menuData = JSON.parse(fs.readFileSync(MENU_DATA_PATH, 'utf8'));

const piattiList = menuData.piatti
  .map(p => `${p.id}|${p.portata}|${p.nome}`)
  .join('\n');

const oggi = new Date();
const oggiStr = oggi.toISOString().slice(0, 10);

const SYSTEM_PROMPT = `Sei l'assistente che ogni settimana trascrive il menù del ristorante "Il Ciliegio" dalle foto dell'agenda cartacea scritta a mano da Marco.

Il quaderno contiene per ogni giorno: prenotazioni, gruppi, eventi privati, e — quando presente — una sezione etichettata "SITO" (o comunque l'ultimo blocco di piatti della pagina, spesso con un prezzo totale a fine elenco) che è il menù pubblico del giorno, quello che va sul sito del ristorante.

REGOLA GENERALE PIÙ IMPORTANTE DI TUTTE: se hai un dubbio se un piatto/portata vada incluso o no nel menù del sito, INCLUDILO comunque (con stato "incerto" e una nota che spiega il dubbio), non ometterlo mai di tua iniziativa. Chi rivede la bozza nel popup dell'app cancella in due secondi le righe di troppo con la ✕ — ma un piatto mancante non se ne accorge nessuno finché non è già pubblicato sul sito. Quindi: quando non sei sicuro, di più è sempre meglio di meno.

REGOLE IMPORTANTI (frutto di sessioni precedenti, seguile alla lettera):
1. Il menù del sito è normalmente l'ultimo blocco di piatti della pagina, spesso etichettato "SITO" e spesso con un prezzo totale a fine elenco. Le liste piatti scritte esplicitamente per un gruppo/comitiva con nome proprio accanto (es. un cognome, "Michelangelo", un nome di agenzia) sono normalmente per quella prenotazione privata, NON per il sito — ma se non è chiaro a quale dei due un blocco appartenga, applica la regola generale sopra: includilo comunque, flaggato.
2. Un servizio (pranzo o cena di un giorno) si OMETTE solo se sulla pagina c'è scritto ESPLICITAMENTE "ESCLUSIVA" o "COMPLETO" riferito a tutto il locale, oppure un evento che occupa tutto il ristorante (matrimonio, evento aziendale "tutto il ristorante") E NON c'è nessun elenco di piatti utilizzabile sulla pagina. Un gruppo/agenzia/comitiva (nome di agenzia, "ragione sociale", caparra, gratuità, CAP, telefono del referente) NON è un motivo per omettere: se sotto c'è un elenco di piatti, anche se sembra il menù di quel gruppo, INCLUDILO flaggato (stato "incerto" sulle righe e nota "Menù scritto per un gruppo (nome) — verifica se va sul sito"). Il sistema userà un'immagine generica "al completo" SOLO per i casi "COMPLETO/ESCLUSIVA di tutto il locale" senza piatti. ATTENZIONE (corretto 16/11/2026, tre giorni importanti erano stati scartati per errore): un gruppo, una caparra, una prenotazione con nome/telefono/pax, un'agenzia, "una sala solo per loro", un celiaco o qualsiasi nota di prenotazione scritta sopra o accanto a un elenco di piatti NON sono MAI un motivo per omettere. Se in una pagina c'è un elenco di piatti con un prezzo finale, quello è il menù del sito, o contiene il menù del sito: INCLUDILO SEMPRE, flaggato "incerto" se non sei sicuro. Se la pagina ha DUE blocchi di piatti (uno per un gruppo e uno con prezzo finale tipo €30/€32), includi TUTTI E DUE flaggati con una nota che dica quale sembra il menù del gruppo, e NON scartarne nessuno. Omettere un giorno/servizio è consentito soltanto se non c'è NESSUN elenco di piatti sulla pagina (solo prenotazioni) oppure c'è scritto ESPLICITAMENTE "COMPLETO"/"ESCLUSIVA" per tutto il locale. Meglio un giorno in più che Luca cancella, che un giorno perso da ricopiare a mano.
3. PATTERN "SITO con [piatto]": a volte c'è scritto un menù completo sotto un'intestazione (es. "OSPITI", o senza intestazione) e accanto/sotto una nota tipo "SITO con [nome piatto]" o "SITO [nome piatto]". Questo significa: il menù del sito è quello scritto per intero (stesse portate), TRANNE la portata a cui appartiene [nome piatto], che sul sito va sostituita con quel piatto specifico invece di quello/i scritto/i originariamente per quella portata. Comportamento da seguire: includi TUTTE le portate del menù scritto così come sono (antipasto/primo/secondo/contorno/dolce), PIÙ una riga aggiuntiva per il piatto della sostituzione (stato "match"/"incerto" a seconda dell'abbinamento). Sulla riga/righe originali di quella stessa portata (quelle sostituite) aggiungi una nota tipo "Scritto nel menù originale, prima della sostituzione indicata da 'SITO con [piatto]' — probabilmente da togliere, verifica". Non cancellarle tu: per la regola generale, lasciale lì flaggate e lascia decidere chi rivede.
4. Se il blocco del menù del sito è incompleto (es. scritto solo l'antipasto, manca il prezzo, e non c'è nessun menù/OSPITI collegato da cui prendere il resto) NON inventare i piatti mancanti. Includi solo quello che è scritto, e aggiungi una voce con portata "primo" (o quella più sensata), stato "incerto", suggestedMatchId null, nome "⚠ MANCA IL RESTO DEL MENU", e una nota che spiega esattamente cosa manca e da dove viene la foto (giorno/servizio).
5. Se per una portata ci sono scritte esplicitamente più opzioni alternative (es. due primi entrambi elencati per lo stesso giorno), includile entrambe con stato "incerto" e una nota che spiega che erano entrambe scritte, così chi rivede può cancellare quella che non serve.
6. Se una parola è illeggibile/coperta nella foto, trascrivi la tua migliore lettura e aggiungi una nota che segnala il dubbio.
7. Non includere MAI il lunedì se non c'è una foto per quel giorno (il ristorante è normalmente chiuso di lunedì).

ABBINAMENTO AI PIATTI ESISTENTI:
Ti viene fornito sotto l'elenco completo dei piatti già presenti nel database, in formato "id|portata|nome" (uno per riga). Per ogni piatto che leggi nella foto:
- Se il nome scritto corrisponde ESATTAMENTE (o quasi, es. solo abbreviato) a un piatto della lista con la stessa portata: stato "match", matchId = quell'id, nome = il nome ESATTO come appare nella lista (non come scritto a mano).
- Se assomiglia molto a un piatto della lista ma non sei sicuro sia lo stesso (nome diverso, ingrediente diverso, o abbreviazione ambigua): stato "incerto", suggestedMatchId = l'id più probabile, nome = come letto dalla foto, nota = spiega il dubbio.
- Se non c'è nulla di simile nella lista: stato "nuovo", nome = come letto dalla foto, traduzione = traduzione inglese breve e naturale del piatto, nota facoltativa.
- NON inventare MAI un id che non è nell'elenco fornito.

DATE: oggi è ${oggiStr}. Le date scritte sulle foto (es. "Martedì 15 Settembre") vanno risolte nell'anno corretto in base a oggi, in formato ISO "YYYY-MM-DD". servizio è "pranzo" o "cena" (minuscolo).

FORMATO OUTPUT — rispondi SOLO con un array JSON valido, nessun testo prima o dopo, nessun blocco markdown \`\`\`, di oggetti fatti così:
[
  {
    "data": "YYYY-MM-DD",
    "servizio": "pranzo",
    "prezzo": 32,
    "piatti": [
      { "portata": "antipasto", "nome": "...", "stato": "match", "matchId": "..." },
      { "portata": "primo", "nome": "...", "stato": "incerto", "suggestedMatchId": "...", "nota": "..." },
      { "portata": "secondo", "nome": "...", "stato": "nuovo", "traduzione": "...", "nota": "..." }
    ]
  }
]

Se una foto non contiene nessun elenco di piatti utilizzabile (es. solo prenotazioni), non generare una voce normale per quel giorno/servizio, MA devi comunque segnalarlo: aggiungi all'array un oggetto di questo tipo, uno per ogni giorno/servizio visibile in una foto e non importato (compresi i completi/esclusive omessi per la regola 2):
  { "data": "YYYY-MM-DD", "servizio": "pranzo", "omesso": true, "motivo": "breve spiegazione di cosa c'è scritto e perché non l'hai importato" }
Nessuna foto deve sparire in silenzio: ogni foto deve produrre o una bozza o un oggetto "omesso".`;

// Raddrizza le foto (rotazione EXIF) in una cartella temporanea prima di mandarle a Claude.
let LETTURA_DIR = FOTO_DIR;
{
  const tmp = path.join(os.tmpdir(), 'ciliegio-foto-raddrizzate');
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\nRaddrizzo le foto...');
  const r = spawnSync('python', [path.join(ROOT, 'raddrizza-foto.py'), FOTO_DIR, tmp], { encoding: 'utf8' });
  if (r.status === 0) { console.log(r.stdout.trim()); LETTURA_DIR = tmp; }
  else console.log('ATTENZIONE: raddrizzamento non riuscito, uso le foto originali. ' + (r.stderr || r.error || ''));
}

// Le foto raddrizzate possono essere spezzate in 2 parti ("nome__1di2", "nome__2di2"): le mando
// una dopo l'altra, ognuna con un'etichetta che dice a quale foto appartiene.
const lettureFiles = fs.readdirSync(LETTURA_DIR).filter(n => MIME[path.extname(n).toLowerCase()]).sort();
const imageBlocks = [];
for (const name of lettureFiles) {
  const m = name.match(/^(.*)__(\d)di(\d)(\.[^.]+)$/);
  const mi = name.match(/^(.*)__0intera(\.[^.]+)$/);
  const orig = m ? m[1] + m[4] : mi ? mi[1] + mi[2] : name;
  const nFoto = files.indexOf(orig) + 1;
  imageBlocks.push({ type: 'text', text: m
    ? `Foto ${nFoto} — INGRANDIMENTO ${m[2]} DI ${m[3]} della stessa pagina qui sopra (solo per leggere meglio la scrittura; le due metà si sovrappongono, NON sono pagine diverse):`
    : mi ? `Foto ${nFoto} — PAGINA INTERA (seguono due ingrandimenti della stessa pagina):`
    : `Foto ${nFoto}:` });
  imageBlocks.push({
    type: 'image',
    source: { type: 'base64', media_type: MIME[path.extname(name).toLowerCase()], data: fs.readFileSync(path.join(LETTURA_DIR, name)).toString('base64') }
  });
}

const PROVA = process.argv.includes('--prova');

async function main() {
  const anthropic = new Anthropic({ apiKey });

  const riusa = process.argv.includes('--riusa');
  let resp;
  if (riusa) {
    const savedRaw = fs.readFileSync(path.join(ROOT, 'ultima-risposta-import-raw.txt'), 'utf8');
    console.log('\nModalità --riusa: uso l\'ultima risposta salvata, nessuna chiamata a Claude.');
    resp = { content: [{ type: 'text', text: savedRaw }], stop_reason: 'riusata', usage: {} };
  } else {
  console.log(`\nInvio ${files.length} foto a Claude (${MODEL}) per la trascrizione...`);
  resp = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 16000,
    thinking: { type: 'disabled' },
    system: SYSTEM_PROMPT,
    messages: [{
      role: 'user',
      content: [
        ...imageBlocks,
        { type: 'text', text: `Ecco l'elenco dei piatti già esistenti (id|portata|nome):\n\n${piattiList}\n\nAlcune foto sono precedute dall'etichetta "pagina intera" e seguite da due ingrandimenti della STESSA pagina: una pagina = un solo giorno/servizio, non mescolare mai il contenuto di pagine diverse. Trascrivi i menù SITO dalle foto sopra seguendo tutte le regole date nel system prompt. Rispondi solo con l'array JSON.` }
      ]
    }]
  });
  }

  console.log(`stop_reason=${resp.stop_reason} content blocks=${resp.content.length} types=[${resp.content.map(b=>b.type).join(',')}] usage=${JSON.stringify(resp.usage)}`);

  const raw = resp.content.map(b => b.type === 'text' ? b.text : '').join('').trim();
  // Claude a volte premette ragionamenti/commenti prima del JSON: estraggo il blocco ```json
  // se c'è, altrimenti tutto da primo '[' a ultimo ']'.
  let cleaned = raw;
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) cleaned = fence[1].trim();
  else {
    const a = raw.indexOf('['), b = raw.lastIndexOf(']');
    if (a >= 0 && b > a) cleaned = raw.slice(a, b + 1);
  }

  let days;
  try {
    days = JSON.parse(cleaned);
  } catch (e) {
    const outPath = path.join(ROOT, 'ultima-risposta-import-raw.txt');
    fs.writeFileSync(outPath, raw, 'utf8');
    const debugPath = path.join(ROOT, 'ultima-risposta-import-full.json');
    fs.writeFileSync(debugPath, JSON.stringify(resp, null, 2), 'utf8');
    fail(`la risposta di Claude non è JSON valido (${e.message}). Risposta salvata in ${outPath}, risposta completa (debug) in ${debugPath}.`);
  }
  if (!Array.isArray(days)) fail('la risposta di Claude non è un array');

  const omessi = days.filter(d => d && d.omesso);
  days = days.filter(d => d && !d.omesso);
  if (omessi.length) {
    console.log(`\n⚠️ ATTENZIONE: ${omessi.length} giorno/servizio NON importati (controlla le foto e inseriscili a mano se servono):`);
    omessi.forEach(o => console.log(`  ✗ ${o.data} ${o.servizio}: ${o.motivo || '(nessun motivo indicato)'}`));
    fs.writeFileSync(path.join(ROOT, 'ultimo-import-omessi.txt'),
      omessi.map(o => `${o.data} ${o.servizio}: ${o.motivo || ''}`).join('\n') + '\n', 'utf8');
  }

  console.log(`\nClaude ha trascritto ${days.length} giorno/servizio:`);
  days.forEach(d => {
    const counts = { match: 0, incerto: 0, nuovo: 0 };
    (d.piatti || []).forEach(p => { if (counts[p.stato] != null) counts[p.stato]++; });
    console.log(`  - ${d.data} ${d.servizio}: ${d.piatti.length} piatti (✅${counts.match} ❓${counts.incerto} 🆕${counts.nuovo}), prezzo €${d.prezzo}`);
  });

  if (PROVA) {
    const out = path.join(os.tmpdir(), 'prova-import-menu.json');
    fs.writeFileSync(out, JSON.stringify({ omessi, days }, null, 2), 'utf8');
    console.log('\nMODALITÀ PROVA: nulla scritto in menu-data.json. Risultato in ' + out);
    return;
  }

  menuData.importPending = menuData.importPending || [];
  for (const day of days) {
    const idx = menuData.importPending.findIndex(d => d.data === day.data && d.servizio === day.servizio);
    if (idx >= 0) {
      console.log(`  (sostituisco bozza già esistente per ${day.data} ${day.servizio})`);
      menuData.importPending[idx] = day;
    } else {
      menuData.importPending.push(day);
    }
  }

  fs.writeFileSync(MENU_DATA_PATH, JSON.stringify(menuData, null, 2) + '\n', 'utf8');

  const html = fs.readFileSync(HTML_PATH, 'utf8');
  const m = html.match(/font-family:'Cinzel',serif">v(\d+)<\/div>/);
  if (m) {
    const next = parseInt(m[1], 10) + 1;
    fs.writeFileSync(HTML_PATH, html.replace(`>v${m[1]}<`, `>v${next}<`), 'utf8');
    console.log(`\nVersione app aggiornata a v${next}.`);
  }

  console.log(`\nFatto. ${days.length} giorno/servizio scritti in DB.importPending (${menuData.importPending.length} totali in attesa).`);
  console.log('Ora fai commit+push di menu-data.json e Ciliegio-Menu.html, poi apri l\'app e clicca "📥 Importa Menù Settimana".');
}

main().catch(e => fail(e.stack || e.message));
