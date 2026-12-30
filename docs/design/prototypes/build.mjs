// Builds the static prototypes from one set of invented graves, so every date, gap and fee on every screen agrees.
// Run: node build.mjs   Writes the .html and .txt files, tokens.css and favicon.svg next to itself.
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const here = (f) => new URL(f, import.meta.url);
const icons = JSON.parse(readFileSync(here('./icons.json'), 'utf8')); // Lucide, ISC licence
const i = (n) => { assert.ok(icons[n], n); return `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${icons[n]}</svg>`; };
const mark = `<svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><path class="o" d="M16 2a14 14 0 0 1 13.900 12.300h-5.100a8.900 8.900 0 0 0-17.600 0H2.100A14 14 0 0 1 16 2z"/><path class="u" d="M2.100 17.700h27.800a14 14 0 0 1-27.800 0z"/></svg>`;
const NAME = 'OpenFriedhof'; // working name, one place to change it

/* ---------- Dates. ISO strings in, UTC inside. ---------- */
const D = (s) => new Date(`${s}T00:00:00Z`);
const iso = (d) => d.toISOString().slice(0, 10);
const plus = (s, y) => { const d = D(s); d.setUTCFullYear(d.getUTCFullYear() + y); return iso(d); };
/** Whole years and remaining days between two days. */
const span = (a, b) => { let y = D(b).getUTCFullYear() - D(a).getUTCFullYear(); if (plus(a, y) > b) y--; return { y, d: Math.round((D(b) - D(plus(a, y))) / 864e5) }; };
const de = (s) => s.split('-').reverse().join('.');
const long = (s, l = 'de-DE') => D(s).toLocaleDateString(l, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const eur = (n) => `${n.toLocaleString('de-DE', { minimumFractionDigits: 2 })}&nbsp;€`;
const TODAY = '2026-12-28', REST = { Sarg: 25, Urne: 20 };

/* ---------- The graves of import-samples/excel-grab-pro-zeile.csv, all invented ---------- */
const G = [
  { nr: 'A/01/01', art: 'Wahlgrab, 2 Stellen', recht: '2031-05-14', b: [['Otto Beispiel', '2001-05-15', 'Sarg']] },
  { nr: 'A/01/02', art: 'Wahlgrab, 1 Stelle', recht: '2027-02-28', b: [['Käthe Müster', '2012-06-20', 'Urne']] },
  { nr: 'A/01/03', art: 'Wahlgrab, 2 Stellen', recht: '2027-06-30', b: [['Karl Probe', '1997-07-02', 'Sarg']] },
  { nr: 'A/01/04', art: 'Reihengrab', b: [['Paul Muster', '2002-04-11', 'Sarg']] },
  { nr: 'B/02/01', art: 'Urnenwahlgrab, 2 Stellen', recht: '2026-09-30', b: [['Anna Fiktiv', '2004-10-01', 'Urne']] },
  { nr: 'B/02/03', art: 'Wahlgrab, 2 Stellen', unklar: true, b: [] },
  { nr: 'B/02/04', art: 'Gemeinschaftsgrab', b: [['Berta Still', '2010-08-03', 'Urne']] },
  { nr: 'C/01/01', art: 'Wahlgrab, 2 Stellen', b: [] },
].map((g) => ({ ...g, b: g.b.map(([name, tag, art]) => ({ name, tag, art, ruhe: plus(tag, REST[art]) })) }));
const byNr = Object.fromEntries(G.map((g) => [g.nr, g]));
// The table in product.md, section 7.
assert.deepEqual(G.map((g) => g.b[0]?.ruhe), ['2026-05-15', '2032-06-20', '2022-07-02', '2027-04-11', '2024-10-01', undefined, '2030-08-03', undefined]);
const STATE = {
  'A/01/01': ['laeuft', 'läuft'], 'A/01/02': ['luecke', 'Lücke'], 'A/01/03': ['endet', 'endet 2027'], 'A/01/04': ['endet', 'endet 2027'],
  'B/02/01': ['ende', 'abgelaufen, nicht frei'], 'B/02/03': ['unklar', 'unklar, nicht frei'], 'B/02/04': ['laeuft', 'läuft'], 'C/01/01': ['frei', 'frei'],
};
const ICON = { laeuft: 'check', luecke: 'triangle-alert', endet: 'clock', ende: 'triangle-alert', unklar: 'circle-question-mark', frei: 'circle-dashed' };
const state = (k, t) => `<span class="state state--${k}">${i(ICON[k])}${t}</span>`;

/* ---------- A new burial in A/01/01. More than six months count as a full year (a setting). ---------- */
const NEU = '2026-03-10', FEE = 30, PLACES = 2;
const fall = (art) => {
  const g = byNr['A/01/01'], ruhe = plus(NEU, REST[art]), gap = span(g.recht, ruhe), years = gap.y + (gap.d > 183 ? 1 : 0);
  return { art, ruhe, gap, years, bis: plus(g.recht, years), sum: years * PLACES * FEE };
};
const U = fall('Urne'), S = fall('Sarg');
assert.deepEqual([U.ruhe, U.gap, U.years, U.sum, U.bis], ['2046-03-10', { y: 14, d: 300 }, 15, 900, '2046-05-14']);
const gapText = (g) => `${g.y} Jahre und ${g.d} Tage`;

/* ---------- The ground line. Bars are positions in per cent on one time axis. ---------- */
const at = (s, [a, b]) => Math.min(100, Math.max(0, ((D(s) - D(a)) / (D(b) - D(a))) * 100));
const xy = (a, b) => `style="--a:${a.toFixed(2)};--b:${b.toFixed(2)}"`;
/** bars: [kind, from, to, text]. Kinds: recht, neu, luecke, ruhe, offen. */
const row = (bars, ax, below) => {
  const p = bars.map(([k, a, b, t]) => [k, xy(at(a, ax), at(b, ax)), t, at(TODAY, ax) - at(a, ax)]);
  const b = `<div class="s-bars" aria-hidden="true">${p.map(([k, s]) => `<i class="s-bar ${k}" ${s}></i>`).join('')}</div>`;
  const t = p.some((x) => x[2]) ? `<div class="s-ts">${p.filter((x) => x[2]).map(([k, s, x, d]) => `<span class="s-t ${k}${d > 0 && d < 3 ? ' late' : ''}" ${s}>${x}</span>`).join('')}</div>` : '';
  return `<div class="s-row">${below ? b + t : t + b}</div>`;
};
const section = ({ ax, over = [], under = [], ticks, cls = '', label }) => {
  const now = at(TODAY, ax);
  const axis = ticks ? `<div class="s-axis" aria-hidden="true">${ticks.map((y) => { const x = at(`${y}-01-01`, ax); return `<span ${xy(x, x)}${Math.abs(x - now) < 8 ? ' class="near"' : x < 3 ? ' class="first"' : ''}>${y}</span>`; }).join('')}<span class="s-now" ${xy(now, now)}>heute</span></div>` : '';
  return `<div class="s ${cls}" ${label ? `role="group" aria-label="${label}"` : 'aria-hidden="true"'} style="--now:${now.toFixed(2)}">${over.length ? row(over, ax, false) : '<div class="s-row s-empty"></div>'}<div class="s-line"></div>${under.map((r) => row(r, ax, true)).join('') || '<div class="s-row s-empty"></div>'}${axis}</div>`;
};
const mini = (g, ax) => {
  if (g.unklar) return section({ ax, over: [['offen', ax[0], ax[1]]], under: [[['offen', ax[0], ax[1]]]], cls: 's--sm' });
  const last = g.b.map((x) => x.ruhe).sort().at(-1), over = [];
  if (g.recht) { over.push(['recht', ax[0], g.recht]); if (last > g.recht && g.recht > TODAY) over.push(['luecke', g.recht, last]); }
  return section({ ax, over, under: g.b.length ? [g.b.map((x) => ['ruhe', x.tag, x.ruhe])] : [], cls: 's--sm' });
};
const AX = ['2022-01-01', '2036-01-01'], AXL = ['2000-01-01', '2052-01-01'];
const big = (f, { after = false, name } = {}) => section({
  ax: AXL, ticks: [2000, 2010, 2020, 2030, 2040, 2050], label: `Grab A/01/01: Nutzungsrecht bis ${de(after ? f.bis : '2031-05-14')}, letzte Ruhezeit bis ${de(f.ruhe)}`,
  over: after ? [['recht', '2001-05-15', f.bis, `Nutzungsrecht bis ${de(f.bis)}`]]
    : [['recht', '2001-05-15', '2031-05-14', 'Nutzungsrecht bis 14.05.2031'], ['luecke', '2031-05-14', f.ruhe, `fehlt: ${f.gap.y} Jahre, ${f.gap.d} Tage`]],
  under: [[['ruhe', '2001-05-15', '2026-05-15', 'Otto Beispiel, Sarg, bis 15.05.2026']], [['ruhe', NEU, f.ruhe, `${name ?? f.art}, bis ${de(f.ruhe)}`]]],
});

const page = (o) => `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${o.title}</title>
<meta name="description" content="${o.desc}">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex">
<link rel="icon" href="favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${o.css}">
</head>
<body${o.body ? ` class="${o.body}"` : ''}>
${o.html}
</body>
</html>
`;

/* ---------- Landing page ---------- */
const HX = [NEU, '2048-03-10'];
const kind = (f, on) => `<input type="radio" name="art" id="k-${f.art}" value="${f.art}"${on ? ' checked' : ''}><label for="k-${f.art}">${f.art}, ${REST[f.art]} Jahre</label>`;
const rowState = (k, t, text, draw) => `<li><b class="st">${t}</b>${draw}<p>${text}</p></li>`;
const SX = ['2024-01-01', '2044-01-01'];
const landing = page({
  title: `${NAME}: Friedhofsverwaltung für kleine Träger`, desc: 'Quelloffene Friedhofsverwaltung für Kirchengemeinden und kleine Kommunen. Sie rechnet vor, wie lange ein Grab geschützt ist.', css: 'landing.css',
  html: `<a class="skip" href="#main">Zum Inhalt</a>
<header class="container top"><a class="wordmark" href="#main">${mark}${NAME}</a><nav aria-label="Seite"><a href="#wissen">Quellcode</a><a href="#main" lang="en">English</a></nav></header>
<main id="main">
<section class="hero">
  <div class="container hero-text">
    <h1>Wie lange ist dieses Grab geschützt?</h1>
    <div class="hero-do"><p class="lead">${NAME} rechnet es Dir vor. Für Kirchengemeinden und kleine Kommunen.</p><a class="btn btn--primary" href="app-uebersicht.html">Demo öffnen</a></div>
  </div>
  <div class="hero-over"><div class="container"><div class="hx">
    <p class="ht recht" ${xy(0, at('2031-05-14', HX))}>Nutzungsrecht bis 14.05.2031</p><p class="ht luecke" ${xy(at('2031-05-14', HX), at(U.ruhe, HX))}>Hier fehlen ${gapText(U.gap)}</p>
    <i class="hb recht" ${xy(0, at('2031-05-14', HX))}></i><i class="hb luecke" ${xy(at('2031-05-14', HX), at(U.ruhe, HX))}></i>
  </div></div></div>
  <div class="hero-under earth"><div class="container"><div class="hx">
    <i class="hb ruhe" ${xy(0, at(U.ruhe, HX))}></i>
    <div class="answer" ${xy(0, at(U.ruhe, HX))}><p>Urne, beigesetzt am 10.03.2026, Ruhezeit 20 Jahre<br>Beispiel, alle Angaben erfunden</p><p class="date">bis 10. März 2046</p></div>
  </div></div></div>
</section>

<section class="container part try">
  <div class="head"><h2>Ein Grab hat zwei Fristen</h2><p>Über der Linie steht das Nutzungsrecht der Angehörigen, darunter die Ruhezeit der Verstorbenen. Geräumt wird erst, wenn beide vorbei sind.</p></div>
  <fieldset class="seg"><legend>Was wird in Grab A/01/01 beigesetzt?</legend>${kind(U, true)}${kind(S)}</fieldset>
  ${[U, S].map((f) => `<div class="v v-${f.art}">${big(f)}<p class="sum"><b>${f.years} Jahre</b> mehr Nutzungsrecht, <span>mal ${PLACES} Stellen, mal ${FEE} €, macht</span> <b>${f.sum.toLocaleString('de-DE')} €</b></p></div>`).join('\n  ')}
</section>

<section class="container part states">
  <h2>Unklar heißt nie frei</h2>
  <ul>
    ${rowState('laeuft', 'läuft', 'Das Recht deckt die Ruhezeit.', section({ ax: SX, over: [['recht', '2024-01-01', '2040-05-01']], under: [[['ruhe', '2024-01-01', '2037-01-01']]] }))}
    ${rowState('luecke', 'Lücke', 'Die Ruhezeit reicht weiter als das Recht.', section({ ax: SX, over: [['recht', '2024-01-01', '2030-05-01'], ['luecke', '2030-05-01', '2039-01-01']], under: [[['ruhe', '2024-01-01', '2039-01-01']]] }))}
    ${rowState('unklar', 'unklar', 'Ein Datum fehlt. Niemand bekommt das Grab angeboten.', section({ ax: SX, over: [['offen', SX[0], SX[1]]], under: [[['offen', SX[0], SX[1]]]] }))}
    ${rowState('frei', 'frei', 'Niemand ruht hier, kein Recht läuft.', section({ ax: SX }))}
  </ul>
</section>

<section class="container part view">
  <div class="head"><h2>Zuerst, was nicht warten kann</h2><p>Du öffnest die App zweimal im Monat? Dann steht oben, welche Gräber Dich jetzt brauchen, und warum.</p></div>
  <figure><picture><source srcset="img/uebersicht-390-dark.png" media="(max-width: 700px) and (prefers-color-scheme: dark)" width="390" height="844"><source srcset="img/uebersicht-390.png" media="(max-width: 700px)" width="390" height="844"><source srcset="img/uebersicht-dark.png" media="(prefers-color-scheme: dark)"><img src="img/uebersicht.png" alt="Übersicht der App: drei Gräber mit Fristen, je mit Begründung und nächstem Schritt" width="1240" height="900" loading="lazy"></picture></figure>
</section>

<section class="earth part paper"><div class="container">
  <figure><img src="img/bescheid.png" alt="Gebührenbescheid über 900 Euro mit Zeichnung der Fristen und Rechenweg" width="794" height="1123" loading="lazy"></figure>
  <div class="paper-text"><h2>Der Bescheid zeigt seinen Rechenweg</h2><p>Jahre, Stellen, Betrag: Alles steht auf dem Papier. Briefe an Angehörige tragen Euren Briefkopf und sagen Sie.</p><a href="bescheid-beispiel.pdf">Beispiel als PDF ansehen</a></div>
</div></section>

<section class="container part import">
  <div class="head"><h2>Deine Excel-Liste ist der Anfang</h2><p>Du siehst alles vorher und kannst einen Import ganz zurücknehmen.</p></div>
  <table><thead><tr><th scope="col">In Deiner Liste</th><th scope="col">In der App</th></tr></thead><tbody>
    <tr><td>c02/08-11</td><td>bleibt Grabnummer, wird kein Datum</td></tr>
    <tr><td>Probe, Hanna</td><td>wird Nutzungsberechtigte</td></tr>
    <tr><td>beigesetzt 1989</td><td>bleibt stehen, das Grab gilt als unklar</td></tr>
    <tr><td>?</td><td>wird eine offene Frage</td></tr>
  </tbody></table>
</section>

<section class="container part facts" id="wissen">
  <h2>Offen, auch in dem, was fehlt</h2>
  <dl>
    <div><dt>Quelloffen</dt><dd>AGPL-3.0. Lies, ändere und betreibe den Code selbst.</dd></div>
    <div><dt>Gehostet</dt><dd>Kein Server? <a href="#wissen">Schreib uns</a>, wir betreiben die App.</dd></div>
    <div><dt>Mit Claude</dt><dd>Dein KI-Assistent fragt Fristen über den MCP-Server ab. Bescheide gibt ein Mensch frei.</dd></div>
    <div><dt>Noch nicht dabei</dt><dd>Ein anklickbarer Lageplan. Häng Euren Papierplan als Datei an.</dd></div>
  </dl>
</section>
</main>
<footer class="close">
  <div class="container close-over"><h2>Sieh Dir acht erfundene Gräber an</h2><a class="btn btn--primary" href="app-uebersicht.html">Demo öffnen</a></div>
  <div class="earth"><div class="container foot"><a class="wordmark" href="#main">${mark}${NAME}</a><p><a href="#main">Impressum</a><a href="#main">Datenschutz</a><a href="#wissen">Quellcode</a></p></div></div>
</footer>`,
});

/* ---------- App shell ---------- */
const NAV = [['Übersicht', 'house', 'app-uebersicht.html'], ['Gräber', 'rows-3', 'app-grab.html'], ['Beisetzungen', 'calendar-days', 'app-beisetzung.html'], ['Berechtigte', 'users', '#m'], ['Bescheide', 'file-text', 'pdf-bescheid.html'], ['Standprüfung', 'clipboard-check', '#m'], ['Einstellungen', 'settings', 'app-zustaende.html']];
const app = (o) => page({ ...o, css: 'app.css', title: `${o.title}, ${NAME}`, html: `<a class="skip" href="#m">Zum Inhalt</a>
<p class="demo">Demo mit erfundenen Gräbern und Namen. Nichts wird verschickt.</p>
<div class="shell">
<aside class="rail"><a class="wordmark" href="index.html">${mark}${NAME}</a><p class="place"><b>Friedhof Beispielhausen</b><span>Ev. Kirchengemeinde</span></p>
<nav aria-label="Hauptmenü">${NAV.map(([l, ic, h], n) => `<a href="${h}"${n === o.nav ? ' aria-current="page"' : ''}>${i(ic)}${l}</a>`).join('')}</nav>
<div class="rail-foot"><button type="button">${i('message-square')}Feedback</button><button type="button" data-theme-toggle>${i('sun-moon')}Hell oder dunkel</button></div></aside>
<main id="m" tabindex="-1">${o.main}</main>
</div>
<nav class="tabs" aria-label="Schnellzugriff">${NAV.slice(0, 3).map(([l, ic, h], n) => `<a href="${h}"${n === o.nav ? ' aria-current="page"' : ''}>${i(ic)}${l.replace('Beisetzungen', 'Beisetzung')}</a>`).join('')}<a href="#m">${i('search')}Suchen</a><a href="#m">${i('ellipsis')}Mehr</a></nav>
<script src="app.js"></script>` });

const urgent = [
  ['A/01/02', 'Das Nutzungsrecht endet vor der Ruhezeit', `Recht bis 28.02.2027. Die Urne vom 20.06.2012 ruht 20 Jahre, also bis 20.06.2032.`, 'Verlängerung vorbereiten', true],
  ['A/01/04', 'Der Aushang ist seit 11.10.2026 überfällig', 'Die Ruhezeit endet am 11.04.2027. Eure Satzung verlangt den Hinweis sechs Monate vorher.', 'Aushang drucken'],
  ['B/02/01', 'Recht abgelaufen, Anschrift unbekannt', 'Das Recht endete am 30.09.2026, der letzte Brief kam zurück. Bis zur Räumung ist das Grab nicht frei.', 'Bekanntmachung drucken'],
];
const overview = app({ nav: 0, title: 'Übersicht', desc: 'Was jetzt ansteht, mit Begründung.', main: `
<header class="page-head"><h1>Drei Gräber brauchen Dich zuerst</h1><p>Montag, 28. Dezember 2026. Als Nächstes: Brief zu Grab A/01/03 bis zum 30.12.2026.</p></header>
<ol class="urgent">${urgent.map(([nr, h, why, act, first]) => `<li><a class="nr" href="app-grab.html">${nr}</a><div class="what"><h2>${h}</h2><p>${why}</p>${mini(byNr[nr], AX)}</div><button type="button" class="btn${first ? ' btn--primary' : ''}">${act}</button></li>`).join('')}</ol>
<section><div class="bar-head"><h2>Alle Gräber</h2><p class="key"><span><i class="k recht"></i>Nutzungsrecht</span><span><i class="k ruhe"></i>Ruhezeit</span><span><i class="k offen"></i>Datum fehlt</span></p></div>
<table class="graves"><thead><tr><th scope="col">Grab</th><th scope="col" class="ax">${section({ ax: AX, ticks: [2024, 2030, 2032, 2034], cls: 's--axis' })}<span class="vh">Fristen ab 2022</span></th><th scope="col">Geschützt bis</th><th scope="col">Stand</th></tr></thead><tbody>
${G.map((g) => { const end = [g.recht, ...g.b.map((x) => x.ruhe)].filter(Boolean).sort().at(-1); const [k, t] = STATE[g.nr]; return `<tr><th scope="row"><a href="app-grab.html">${g.nr}</a><small>${g.art}</small></th><td class="ax">${mini(g, AX)}</td><td class="n">${g.unklar ? 'unbekannt' : end ? de(end) : 'kein Schutz'}</td><td>${state(k, t)}</td></tr>`; }).join('\n')}
</tbody></table></section>` });

const grave = app({ nav: 1, title: 'Grab A/01/01', desc: 'Grabakte mit Fristen, Personen und Verlauf.', main: `
<header class="page-head file"><h1>Grab A/01/01</h1><p>Wahlgrab mit zwei Stellen, beide belegt</p><div class="acts"><button type="button" class="btn">Brief schreiben</button><button type="button" class="btn">Beisetzung eintragen</button></div></header>
<section class="until"><h2>Geschützt bis <span>${long(U.bis)}</span></h2><p>Das Nutzungsrecht endet am ${de(U.bis)}, die letzte Ruhezeit am ${de(U.ruhe)}. Es gilt der spätere Tag.</p>
${big(U, { after: true, name: 'Magda Beispiel, Urne' })}</section>
<div class="two">
<section><h2>Wer hier ruht</h2><ul class="rows">
<li><b>Magda Beispiel</b><span>Urne, beigesetzt am 10.03.2026</span><span class="calc">10.03.2026 plus 20 Jahre, Friedhofssatzung § 14: ruht bis <b>10.03.2046</b></span></li>
<li><b>Otto Beispiel</b><span>Sarg, beigesetzt am 15.05.2001</span><span class="calc">15.05.2001 plus 25 Jahre, Friedhofssatzung § 14: ruhte bis <b>15.05.2026</b></span></li></ul></section>
<section><h2>Wer sich kümmert</h2><ul class="rows">
<li><b>Erna Beispiel</b><span>Nutzungsberechtigte seit 14.05.2001</span><span>Lindenweg 3, 00000 Beispielhausen</span></li>
<li class="ask">${state('unklar', 'Keine Nachfolge benannt')}<span>Frag beim nächsten Brief danach.</span><button type="button" class="btn">Nachfolge eintragen</button></li></ul></section>
</div>
<section><h2>Verlauf</h2><table class="log"><tbody>
<tr><td class="n">28.12.2026</td><td>Bescheid 2026/014 über ${eur(U.sum)} festgesetzt</td><td><a href="pdf-bescheid.html">Bescheid öffnen</a></td></tr>
<tr><td class="n">28.12.2026</td><td>Recht um 15 Jahre verlängert, vorher bis 14.05.2031</td><td>R. Sommer</td></tr>
<tr><td class="n">28.12.2026</td><td>Beisetzung vom 10.03.2026 nachgetragen, Register Nr. 9</td><td>R. Sommer</td></tr>
<tr><td class="n">27.12.2026</td><td>Aus Excel-Liste übernommen, Zeile 2</td><td>Import</td></tr></tbody></table></section>` });

const steps = ['Grab', 'Frist', 'Angaben', 'Gebühr', 'Prüfen'];
const burial = app({ nav: 2, title: 'Beisetzung eintragen', desc: 'Schritt 2: Reicht das Nutzungsrecht?', main: `
<header class="page-head"><h1>Reicht das Nutzungsrecht?</h1><p>Beisetzung in Grab A/01/01, Wahlgrab mit zwei Stellen</p></header>
<ol class="steps">${steps.map((s, n) => `<li${n === 1 ? ' aria-current="step"' : n < 1 ? ' class="done"' : ''}>${n < 1 ? i('check') : ''}${s}</li>`).join('')}</ol>
<form class="try">
<div class="ask-row"><fieldset class="seg"><legend>Art der Beisetzung</legend>${kind(U, true)}${kind(S)}</fieldset>
<div class="field"><label for="tag">Tag der Beisetzung</label><input id="tag" name="tag" value="10.03.2026" inputmode="numeric" autocomplete="off"></div></div>
${[U, S].map((f) => `<div class="v v-${f.art}"><section class="until"><h2>Nein, es fehlen <span>${gapText(f.gap)}</span></h2><p>Die Ruhezeit läuft bis ${de(f.ruhe)}, das Nutzungsrecht nur bis 14.05.2031.</p>${big(f, { name: `Neue Beisetzung, ${f.art}` })}</section>
<section class="reckon"><h2>So wird verlängert</h2><dl>
<div><dt>Fehlende Zeit</dt><dd>${gapText(f.gap)}</dd></div>
<div><dt>Aufgerundet, weil mehr als sechs Monate übrig sind</dt><dd>${f.years} Jahre</dd></div>
<div><dt>Neues Ende des Nutzungsrechts</dt><dd>${de(f.bis)}</dd></div>
<div class="total"><dt>${f.years} Jahre mal ${PLACES} Stellen mal ${eur(FEE)}</dt><dd>${eur(f.sum)}</dd></div></dl>
<p class="hint">Ruhezeit, Rundung und Gebühr stehen in Euren Einstellungen, Fassung vom 01.01.2025.</p></section></div>`).join('\n')}
<div class="acts end"><button type="button" class="btn">Zurück</button><button type="button" class="btn btn--primary">Verlängern und weiter</button></div></form>` });

const statesPage = app({ nav: 6, title: 'Bausteine', desc: 'Zustände der Bausteine für den Nachbau.', main: `
<header class="page-head"><h1>Bausteine und Zustände</h1><p>Für den Nachbau. Kein Bildschirm der App.</p></header>
<section><h2>Die Erdlinie, sechs Fälle</h2><table class="graves"><tbody>${[['A/01/01', 'Recht und Ruhezeit laufen'], ['A/01/02', 'Ruhezeit reicht weiter als das Recht'], ['A/01/03', 'Ende im nächsten Jahr'], ['B/02/01', 'Beides vorbei, noch nicht geräumt'], ['B/02/03', 'Ein Datum fehlt'], ['C/01/01', 'Niemand ruht hier']].map(([n, t]) => `<tr><th scope="row">${state(...STATE[n])}</th><td class="ax">${mini(byNr[n], AX)}</td><td>${t}</td></tr>`).join('')}</tbody></table></section>
<section><h2>Knöpfe</h2><div class="acts"><button type="button" class="btn btn--primary">Bescheid festsetzen</button><button type="button" class="btn">Zurück</button><button type="button" class="btn" disabled>Gesperrt</button><button type="button" class="btn" aria-busy="true">Wird gespeichert…</button></div></section>
<section><h2>Felder</h2><div class="cols"><div class="field"><label for="f1">Grabnummer</label><input id="f1" value="A/01/01"><p>Frei wählbar, wie auf Eurem Plan.</p></div><div class="field"><label for="f2">Tag der Beisetzung</label><input id="f2" value="31.02.2026" aria-invalid="true" aria-describedby="f2e"><p class="err" id="f2e">${i('triangle-alert')}Den 31.02. gibt es nicht. Kennst Du nur das Jahr, trag 2026 ein.</p></div><div class="field"><label for="f3">Registernummer</label><input id="f3" value="9" disabled><p>Vergibt die App. Keine Nummer wird zweimal benutzt.</p></div></div></section>
<section><h2>Leer, lädt, Fehler, Rückfrage</h2><div class="cols">
<div class="box"><h3>Noch keine Gräber</h3><p>Fang mit Deiner Excel-Liste an oder mit einer Karte.</p><button type="button" class="btn">Liste einlesen</button></div>
<div class="box" aria-busy="true"><h3>Gräber werden geladen</h3><i class="sk"></i><i class="sk"></i><i class="sk"></i></div>
<div class="box is-err" role="alert"><h3>Nicht gespeichert</h3><p>Die Verbindung ist weg. Deine Eingaben stehen noch hier.</p><button type="button" class="btn">Noch einmal speichern</button></div>
<div class="box"><h3>Grab B/02/01 räumen?</h3><p>Recht und Ruhezeit sind vorbei. Das lässt sich nicht zurücknehmen.</p><button type="button" class="btn btn--danger">Räumung freigeben</button></div></div></section>` });

/* ---------- PDF: fee notice. Written in Sie, always light. ---------- */
const PX = ['2025-01-01', '2047-06-01'];
const pdf = page({ title: 'Gebührenbescheid 2026/014, Muster', desc: 'Beispiel eines Gebührenbescheids mit erfundenen Angaben.', css: 'pdf.css', html: `<main class="a4">
<header><p class="from">Ev. Kirchengemeinde Beispielhausen<br>Friedhofsverwaltung</p><p class="muster">Muster mit erfundenen Angaben</p></header>
<div class="addr"><p class="back">Ev. Kirchengemeinde, Kirchgasse 2, 00000 Beispielhausen</p><p>Frau<br>Erna Beispiel<br>Lindenweg 3<br>00000 Beispielhausen</p></div>
<dl class="ref"><div><dt>Bescheid</dt><dd>2026/014</dd></div><div><dt>Grab</dt><dd>A/01/01</dd></div><div><dt>Datum</dt><dd>28.12.2026</dd></div><div><dt>Auskunft</dt><dd>Ruth Sommer<br>00000 / 000 00</dd></div></dl>
<h1>Gebührenbescheid</h1>
<p>Sehr geehrte Frau Beispiel,</p>
<p>am 10. März 2026 wurde in Ihrem Wahlgrab die Urne von Magda Beispiel beigesetzt. Sie ruht dort 20 Jahre. Ihr Nutzungsrecht wird deshalb um 15 Jahre verlängert.</p>
${section({ ax: PX, label: 'Nutzungsrecht bisher bis 14.05.2031, verlängert bis 14.05.2046, Ruhezeit bis 10.03.2046', over: [['recht', PX[0], '2031-05-14', 'bisher bis 14.05.2031'], ['neu', '2031-05-14', U.bis, `Verlängerung bis ${de(U.bis)}`]], under: [[['ruhe', NEU, U.ruhe, `Ruhezeit der Urne bis ${de(U.ruhe)}`]]] })}
<p class="small">Über der Linie: Ihr Nutzungsrecht. Unter der Linie: die Ruhezeit. Es fehlen ${gapText(U.gap)}. Ein Rest von mehr als sechs Monaten zählt als volles Jahr (§ 6 Gebührensatzung).</p>
<table><thead><tr><th scope="col">Gebühr</th><th scope="col" class="n">Jahre</th><th scope="col" class="n">Stellen</th><th scope="col" class="n">je Jahr und Stelle</th><th scope="col" class="n">Betrag</th></tr></thead>
<tbody><tr><td>Verlängerung Wahlgrab, Tarif 2.1</td><td class="n" data-l="Jahre">${U.years}</td><td class="n" data-l="Stellen">${PLACES}</td><td class="n" data-l="je Jahr und Stelle">${eur(FEE)}</td><td class="n" data-l="Betrag">${eur(U.sum)}</td></tr></tbody>
<tfoot><tr><th scope="row" colspan="4">Festgesetzte Gebühr</th><td class="n">${eur(U.sum)}</td></tr></tfoot></table>
<p>Bitte überweisen Sie den Betrag bis zum <b>31.01.2027</b> auf das Konto DE00 0000 0000 0000 0000 00, Verwendungszweck 2026/014.</p>
<p>Grundlage ist die Friedhofsgebührensatzung vom 01.01.2025.</p>
<section class="remedy"><h2>Rechtsbehelfsbelehrung</h2><p>Hier steht der Text, den der Friedhofsträger hinterlegt hat. Solange er fehlt, lässt sich kein Bescheid festsetzen.</p></section>
<p class="sign">Im Auftrag<br>Ruth Sommer</p>
<footer><p>Ev. Kirchengemeinde Beispielhausen, Kirchgasse 2, 00000 Beispielhausen</p><p>Seite 1 von 1</p></footer>
</main>` });

/* ---------- E-mail: one frame, plain text first. No names of the dead or the living in a mail. ---------- */
const css = readFileSync(here('../tokens.css'), 'utf8');
const hex = (n) => { const m = css.match(new RegExp(`--${n}: (?:light-dark\\((#\\w{6}), (#\\w{6})\\)|(#\\w{6}));`)); return m[3] ? [m[3], m[3]] : [m[1], m[2]]; };
const C = Object.fromEntries(Object.entries({ ground: 'ground', sheet: 'surface', field: 'rail', onField: 'rail-ink', ink: 'ink', meta: 'ink-3', accent: 'accent', onAccent: 'accent-ink', recht: 'recht', ruhe: 'ruhe' }).map(([k, v]) => [k, hex(v)]));
const TEXT = "font-family:'Hanken Grotesk',-apple-system,'Segoe UI',Roboto,Arial,sans-serif;", HEAD = "font-family:Piazzolla,Georgia,'Times New Roman',serif;font-weight:600;";
const bg = (c) => `.${c}{background:${C[c][1]}!important}`;
/** One bar of the drawing as table cells, so Outlook keeps it. */
const mbar = (cls, pct) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td class="${cls}" width="${pct}%" height="16" style="height:16px;font-size:0;line-height:0;background:${C[cls][0]}">&nbsp;</td><td style="font-size:0;line-height:0">&nbsp;</td></tr></table>`;
const mail = (m) => {
  const p = (t, meta) => `<p class="${meta ? 'meta' : 'ink'}" style="margin:0 0 ${meta ? 24 : 16}px;${TEXT}font-size:${meta ? 15 : 17}px;line-height:${meta ? 22 : 26}px;color:${C[meta ? 'meta' : 'ink'][0]};overflow-wrap:anywhere">${t}</p>`;
  return `<!DOCTYPE html>
<html lang="${m.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${m.subject}</title>
<style>:root{color-scheme:light dark}@media (prefers-color-scheme:dark){${['ground', 'sheet', 'recht', 'ruhe'].map(bg).join('')}.field{background:${C.field[1]}!important;color:${C.onField[1]}!important}.ink{color:${C.ink[1]}!important}.line{background:${C.ink[1]}!important}.meta{color:${C.meta[1]}!important}.button{background:${C.accent[1]}!important}.button a{color:${C.onAccent[1]}!important}}</style></head>
<body class="ground" style="margin:0;padding:0;background:${C.ground[0]}">
<table role="presentation" class="ground" width="100%" cellpadding="0" cellspacing="0" style="background:${C.ground[0]}"><tr><td align="center" style="padding:16px 8px 32px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;text-align:left">
<tr><td class="field" style="padding:12px 24px;background:${C.field[0]};${HEAD}font-size:22px;line-height:36px;color:${C.onField[0]}"><img src="logo-mail.png" width="36" height="36" alt="" style="border:0;vertical-align:middle;margin-right:12px">${NAME}</td></tr>
<tr><td class="sheet" style="padding:32px 24px 16px;background:${C.sheet[0]}">
<h1 class="ink" style="margin:0 0 24px;${HEAD}font-size:28px;line-height:34px;color:${C.ink[0]};overflow-wrap:anywhere">${m.subject}</h1>
${p(m.hello)}
${p(m.what)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 24px"><tr><td class="ink" style="padding:0 0 6px;${TEXT}font-size:15px;line-height:20px;color:${C.ink[0]}">${m.right}</td></tr><tr><td>${mbar('recht', 72)}</td></tr><tr><td class="line" height="3" style="height:3px;font-size:0;line-height:0;background:${C.ink[0]}">&nbsp;</td></tr><tr><td>${mbar('ruhe', 28)}</td></tr><tr><td class="ink" style="padding:6px 0 0;${TEXT}font-size:15px;line-height:20px;color:${C.ink[0]}">${m.rest}</td></tr></table>
${p(m.todo)}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0"><tr><td class="button" style="border-radius:2px;background:${C.accent[0]};mso-padding-alt:12px 24px"><a href="${m.url}" style="display:inline-block;padding:12px 24px;mso-padding-alt:0;${TEXT}font-size:17px;line-height:24px;font-weight:600;color:${C.onAccent[0]};text-decoration:none">${m.button}</a></td></tr></table>
${p(m.url, true)}
${p(m.why, true)}
</td></tr></table></td></tr></table>
</body></html>
`;
};
const mailText = (m) => [m.hello, m.what, `${m.right}\n${m.rest}`, m.todo, `${m.button}: ${m.url}`, m.why].join('\n\n') + '\n';
const due = '30.12.2026', MAILS = {
  de: { lang: 'de', subject: 'Grab A/01/03: Brief bis 30.12.2026', hello: 'Hallo Ruth,', what: 'das Nutzungsrecht an Grab A/01/03 endet am 30.06.2027. Eure Satzung verlangt den Hinweis sechs Monate vorher.', right: 'Nutzungsrecht bis 30.06.2027', rest: 'Ruhezeit seit 02.07.2022 vorbei', todo: `Der Brief ist vorbereitet. Lies ihn durch und schick ihn bis zum ${due} ab.`, button: 'Brief ansehen', url: 'https://openfriedhof.example/app/graeber/a-01-03', why: 'Diese Erinnerung kommt an alle, die Fristen verwalten. Namen stehen nur in der App.' },
  en: { lang: 'en', subject: 'Grave A/01/03: letter due 30 December 2026', hello: 'Hello Ruth,', what: 'The right of use for grave A/01/03 ends on 30 June 2027. Your cemetery rules ask for notice six months ahead.', right: 'Right of use until 30 June 2027', rest: 'Rest period ended on 2 July 2022', todo: 'The letter is ready. Read it through and post it by 30 December 2026.', button: 'View the letter', url: 'https://openfriedhof.example/app/graeber/a-01-03', why: 'Everyone who manages deadlines gets this reminder. Names are shown only in the app.' },
};

writeFileSync(here('./tokens.css'), css.replace(/@import '@fontsource[^\n]+\n@import '@fontsource[^\n]+\n/, `/* Prototype copy, written by build.mjs. The product imports both faces from @fontsource-variable. */
@font-face { font-family: 'Piazzolla Variable'; src: url('../fonts/piazzolla-latin-wght-normal.woff2') format('woff2'); font-weight: 100 900; font-display: swap; }
@font-face { font-family: 'Hanken Grotesk Variable'; src: url('../fonts/hanken-grotesk-latin-wght-normal.woff2') format('woff2'); font-weight: 100 900; font-display: swap; }
`));
writeFileSync(here('./favicon.svg'), readFileSync(here('../favicon.svg')));
for (const [f, h] of Object.entries({ 'index.html': landing, 'app-uebersicht.html': overview, 'app-grab.html': grave, 'app-beisetzung.html': burial, 'app-zustaende.html': statesPage, 'pdf-bescheid.html': pdf })) writeFileSync(here(`./${f}`), h);
for (const [l, m] of Object.entries(MAILS)) { writeFileSync(here(`./mail-frist.${l}.html`), mail(m)); writeFileSync(here(`./mail-frist.${l}.txt`), mailText(m)); }
console.log('built');
