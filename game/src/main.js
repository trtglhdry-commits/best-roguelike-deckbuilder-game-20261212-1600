// Emberfall — a complete roguelike deckbuilder.
// Climb a 12-floor branching map, build a deck card by card, read enemy intents,
// stack relics and potions, and kill the Ember King at the top. One run, no saves:
// death ends it, and the next seed deals a different tower.
import { CLASSES, CARDS, REWARD_POOL, RARITY_PRICE, ENEMIES, NORMAL_ENCOUNTERS,
         ELITE_ENCOUNTERS, RELICS, POTIONS, EVENTS } from './data.js';
import { sfx, setMuted, isMuted, startPad } from './audio.js';

const $ = (s, r = document) => r.querySelector(s);
const stage = $('#stage');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- seeded RNG: every run is a seed, shareable via ?seed= ----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
let rng = mulberry32(1);
const ri = (a, b) => a + Math.floor(rng() * (b - a + 1));       // int in [a,b]
const pick = arr => arr[Math.floor(rng() * arr.length)];
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// ---------- run state ----------
let uid = 1;
const inst = (id, up = false) => ({ id, up, uid: uid++ });
const fxOf = c => ({ ...CARDS[c.id].fx, ...(c.up ? CARDS[c.id].up : {}) });
const nameOf = c => CARDS[c.id].name + (c.up ? '+' : '');
const hasRelic = id => G.relics.includes(id);

let G = null;   // the run
let P = null;   // combat-only player state
let selClass = 0;

function newRun(cls, seed) {
  rng = mulberry32(seed);
  G = {
    cls, seed, hp: cls.hp, maxhp: cls.hp, gold: cls.gold,
    deck: cls.deck.map(id => inst(id)),
    relics: [], potions: [null, null, null],
    map: [], pos: null, visited: new Set(), floor: 0,
    screen: 'title', busy: false, selected: null,
    kills: 0, cardsPlayed: 0, damageDealt: 0, combatsWon: 0,
    reward: null, shop: null, event: null, log: '',
  };
  gainRelic(cls.relic, true);
  genMap();
}

// ---------- map generation: 12 floors, branching paths, boss on top ----------
const NODE_ICON = { battle:'⚔️', elite:'💀', rest:'🏕️', shop:'🛒', event:'❓', treasure:'🎁', boss:'👑' };
const NODE_NAME = { battle:'Battle', elite:'Elite — relic reward', rest:'Rest site', shop:'Shop',
                    event:'Unknown', treasure:'Treasure', boss:'THE EMBER KING' };

function genMap() {
  G.map = [];
  for (let f = 1; f <= 12; f++) {
    const n = f === 12 ? 1 : f === 11 ? 2 : f === 1 ? ri(2, 3) : ri(2, 4);
    const nodes = [];
    for (let i = 0; i < n; i++) {
      const x = 50 + (i - (n - 1) / 2) * 23 + ri(-4, 4);
      nodes.push({ id: `${f}-${i}`, floor: f, x: clamp(x, 10, 90),
                   y: 95 - (f - 1) * (80 / 11), type: nodeType(f), next: [] });
    }
    G.map.push(nodes);
  }
  for (let f = 0; f < 11; f++) {
    const cur = G.map[f], nxt = G.map[f + 1];
    for (const node of cur) {
      const sorted = [...nxt].sort((a, b) => Math.abs(a.x - node.x) - Math.abs(b.x - node.x));
      node.next.push(sorted[0].id);
      if (sorted[1] && rng() < 0.55) node.next.push(sorted[1].id);
    }
    for (const node of nxt) {           // no orphan rooms: everything is reachable
      if (!cur.some(c => c.next.includes(node.id))) {
        const near = [...cur].sort((a, b) => Math.abs(a.x - node.x) - Math.abs(b.x - node.x))[0];
        near.next.push(node.id);
      }
    }
  }
}
function nodeType(f) {
  if (f === 12) return 'boss';
  if (f === 1) return 'battle';
  if (f === 11) return 'rest';
  if (f === 6) return rng() < 0.5 ? 'treasure' : 'battle';
  const r = rng();
  if (f >= 4 && r < 0.11) return 'elite';
  if (r < 0.24) return 'event';
  if (r < 0.35) return 'shop';
  if (r < 0.44 && f > 2) return 'rest';
  return 'battle';
}
const nodeById = id => G.map.flat().find(n => n.id === id);
function openNodes() {
  if (!G.pos) return G.map[0];
  return nodeById(G.pos).next.map(nodeById);
}

// ---------- relics & potions ----------
function gainRelic(id, silent = false) {
  if (!id || G.relics.includes(id)) { G.gold += 50; return null; }
  G.relics.push(id);
  if (id === 'phoenixegg') { G.maxhp += 14; G.hp = Math.min(G.maxhp, G.hp + 14); }
  if (!silent) sfx.power();
  return RELICS[id];
}
function randomRelic() {
  const pool = Object.keys(RELICS).filter(id => !G.relics.includes(id));
  return pool.length ? pick(pool) : null;
}
function gainPotion(id) {
  const slot = G.potions.indexOf(null);
  if (slot < 0) { G.gold += 25; return false; }
  G.potions[slot] = id;
  return true;
}

// ---------- top bar ----------
function renderTop() {
  const bar = $('#topbar');
  if (!G || G.screen === 'title') { bar.classList.add('hidden'); return; }
  bar.classList.remove('hidden');
  $('#hpfill').style.width = `${clamp(100 * G.hp / G.maxhp, 0, 100)}%`;
  $('#hptext').textContent = `${Math.max(0, G.hp)} / ${G.maxhp}`;
  $('#goldtext').textContent = G.gold;
  $('#floortext').textContent = G.floor ? `${G.floor} / 12` : '–';
  $('#classtext').innerHTML = `${G.cls.hero} <b>${G.cls.name}</b>`;
  $('#deckcount').textContent = G.deck.length;
  $('#relics').innerHTML = G.relics.map(id =>
    `<div class="relic" title="${RELICS[id].name} — ${RELICS[id].text}">${RELICS[id].icon}</div>`).join('');
  $('#potions').innerHTML = G.potions.map((p, i) => p
    ? `<button class="potion" data-potion="${i}" title="${POTIONS[p].name} — ${POTIONS[p].text} (click to use)">${POTIONS[p].icon}</button>`
    : `<div class="potion empty" title="Empty potion slot">·</div>`).join('');
  document.querySelectorAll('[data-potion]').forEach(b =>
    b.addEventListener('click', () => usePotion(+b.dataset.potion)));
}

function usePotion(i) {
  const id = G.potions[i];
  if (!id || G.busy) return;
  if (id !== 'heal' && G.screen !== 'combat') { flashLog('That potion is for combat.'); return; }
  G.potions[i] = null;
  sfx.power();
  if (id === 'heal') { healPlayer(20); flashLog(`🧴 Healed <b>20</b> HP.`); }
  if (id === 'energy') { P.energy += 2; flashLog('⚗️ <b>+2 Energy</b>.'); }
  if (id === 'strength') { P.str += 2; flashLog('🍺 <b>+2 Strength</b>.'); }
  if (id === 'block') { P.block += 16; flashLog('🪨 <b>+16 Block</b>.'); }
  if (id === 'draw') { drawCards(3); flashLog('💧 Drew <b>3</b> cards.'); }
  if (id === 'fire') {
    for (const e of [...P.enemies]) damageEnemy(e, 20);
    flashLog('🍾 Fire Flask: <b>20</b> damage to ALL enemies!');
    afterAction();
  }
  renderTop();
  if (G.screen === 'combat') renderCombat();
}
function healPlayer(n) { G.hp = Math.min(G.maxhp, G.hp + n); renderTop(); }
function flashLog(html) {
  G.log = html;
  const el = $('#logline');
  if (el) el.innerHTML = html;
}

// ---------- card rendering ----------
function cardText(c) {
  const fx = fxOf(c);
  return CARDS[c.id].text.replace(/\{(\w+)\}/g, (_, k) => {
    let v = fx[k] ?? 0;
    if (k === 'dmg' && P && G.screen === 'combat') v = Math.max(0, v + P.str);
    return v;
  });
}
function cardHTML(c, opts = {}) {
  const def = CARDS[c.id];
  const playable = opts.playable !== false;
  const rot = opts.rot || 0;
  return `<div class="card ${def.type} ${def.rarity === 'rare' ? 'rare' : ''} ${playable ? '' : 'unplayable'} ${opts.cls || ''}"
      ${opts.idx !== undefined ? `data-hand="${opts.idx}"` : ''}
      style="transform:rotate(${rot}deg) translateY(${Math.abs(rot) * 1.6}px)"
      title="${def.rarity} ${def.type}">
    <div class="cost">${def.cost}</div>
    <div class="cname">${nameOf(c)}</div>
    <div class="cart" style="background:linear-gradient(160deg,hsl(${def.hue} 65% 42%),hsl(${def.hue + 40} 70% 20%))">${def.icon}</div>
    <div class="ctype">${def.type}</div>
    <div class="ctext">${cardText(c)}</div>
    ${opts.key ? `<div class="key">${opts.key}</div>` : ''}
  </div>`;
}

// ---------- title screen ----------
function showTitle() {
  if (G) G.screen = 'title';
  renderTop();
  const best = +(localStorage.getItem('emberfall-best') || 0);
  const wins = +(localStorage.getItem('emberfall-wins') || 0);
  stage.innerHTML = `<div class="screen" id="title">
    <div class="backdrop"></div><div class="moon"></div>
    <div class="ridge"></div><div class="ridge front"></div>
    <div class="inner">
      <h1 class="game">EMBER<em>FALL</em></h1>
      <div class="tagline">A roguelike deckbuilder — climb <b>12 floors</b>, build your deck card by card,<br>
        read every enemy intent, and kill <b>the Ember King</b>. Death ends the run.</div>
      <div id="classes">${CLASSES.map((c, i) => `
        <div class="classcard ${i === selClass ? 'sel' : ''}" data-class="${i}">
          <div class="face">${c.hero}</div>
          <h3>${c.name}</h3><div class="role">${c.role}</div>
          <p>${c.blurb}</p>
          <div class="meta">❤️ ${c.hp} HP · 🪙 ${c.gold} · ${RELICS[c.relic].icon} ${RELICS[c.relic].name}</div>
        </div>`).join('')}
      </div>
      <button class="bigbtn" id="begin">⚔️ BEGIN THE CLIMB</button>
      <div class="howto"><b>How to play:</b> pick a glowing room on the map. In combat you draw 5 cards and
        spend <b>3 Energy</b> each turn — click a card, then click its target. Enemies telegraph their
        <b>intent</b> above their heads: block the big hits, kill the buffers first.
        Win cards, relics and potions; rest, shop, gamble — then face the King on floor 12.<br>
        Keys: <kbd>1</kbd>–<kbd>9</kbd> play card · <kbd>E</kbd> end turn · <kbd>D</kbd> deck · <kbd>M</kbd> mute
        ${best ? ` · Best score <b>${best}</b>${wins ? ` · 👑 ${wins} win${wins > 1 ? 's' : ''}` : ''}` : ''}</div>
    </div>
  </div>`;
  document.querySelectorAll('[data-class]').forEach(el =>
    el.addEventListener('click', () => { selClass = +el.dataset.class; sfx.click(); showTitle(); }));
  $('#begin').addEventListener('click', () => {
    startPad(); sfx.power();
    const seed = +(new URLSearchParams(location.search).get('seed')) || (Date.now() % 1000000000);
    newRun(CLASSES[selClass], seed);
    showMap();
  });
}

// ---------- map screen ----------
function showMap() {
  G.screen = 'map'; G.selected = null;
  renderTop();
  const open = new Set(openNodes().map(n => n.id));
  let lines = '';
  for (const nodes of G.map) for (const n of nodes) for (const toId of n.next) {
    const t = nodeById(toId);
    const lit = G.pos === n.id || (!G.pos && n.floor === 1);
    lines += `<line x1="${n.x}%" y1="${n.y}%" x2="${t.x}%" y2="${t.y}%"
      stroke="${lit ? '#f2c14e' : '#5a4478'}" stroke-width="${lit ? 3.5 : 2}"
      stroke-dasharray="${lit ? '' : '5 6'}" opacity="${lit ? 0.95 : 0.55}"/>`;
  }
  const deckChips = [...G.deck].sort((a, b) => nameOf(a).localeCompare(nameOf(b)))
    .map(c => `<span class="chip ${c.up ? 'up' : ''}">${CARDS[c.id].icon} ${nameOf(c)}</span>`).join('');
  stage.innerHTML = `<div class="screen" id="map">
    <div class="backdrop"></div><div class="moon"></div><div class="ridge"></div><div class="ridge front"></div>
    <div class="layout">
      <div id="mapbox">
        <h2>THE EMBER TOWER</h2>
        <div class="sub">${G.pos ? `Floor ${G.floor} cleared — choose your next room.` :
          'Choose a glowing room on floor 1 to begin the climb.'} The 👑 Ember King waits on floor 12.</div>
        <svg id="mapsvg">${lines}</svg>
        ${G.map.flat().map(n => `
          <div class="node ${n.type} ${G.visited.has(n.id) ? 'done' : ''} ${G.pos === n.id ? 'here' : ''}
               ${open.has(n.id) ? 'open' : ''}"
               style="left:${n.x}%;top:${n.y}%" ${open.has(n.id) ? `data-node="${n.id}"` : ''}
               title="Floor ${n.floor}: ${NODE_NAME[n.type]}">${NODE_ICON[n.type]}</div>`).join('')}
      </div>
      <div id="mapside">
        <h3>🗺️ THE ROAD AHEAD</h3>
        <div class="legend">
          <span><b>⚔️</b> Battle</span><span><b>💀</b> Elite · relic</span>
          <span><b>🏕️</b> Rest / upgrade</span><span><b>🛒</b> Shop</span>
          <span><b>❓</b> Unknown</span><span><b>🎁</b> Treasure</span>
          <span><b>👑</b> The Ember King</span><span><b>🌱</b> Seed ${G.seed}</span>
        </div>
        <h3>✨ RELICS</h3>
        <div style="color:var(--dim);font-size:14.5px;line-height:1.55">
          ${G.relics.map(id => `${RELICS[id].icon} <b style="color:var(--ink)">${RELICS[id].name}</b> — ${RELICS[id].text}`).join('<br>') || 'None yet.'}
        </div>
        <h3>🂠 YOUR DECK (${G.deck.length})</h3>
        <div class="deckmini">${deckChips}</div>
        <h3>📜 RUN</h3>
        <div style="color:var(--dim);font-size:14.5px;line-height:1.6">
          Combats won <b style="color:var(--ink)">${G.combatsWon}</b> · Kills <b style="color:var(--ink)">${G.kills}</b><br>
          Cards played <b style="color:var(--ink)">${G.cardsPlayed}</b> · Damage dealt <b style="color:var(--ink)">${G.damageDealt}</b>
        </div>
      </div>
    </div>
  </div>`;
  document.querySelectorAll('[data-node]').forEach(el =>
    el.addEventListener('click', () => enterNode(nodeById(el.dataset.node))));
}

function enterNode(node) {
  sfx.click(); startPad();
  G.pos = node.id; G.visited.add(node.id); G.floor = node.floor;
  renderTop();
  if (node.type === 'battle') startCombat(pick(NORMAL_ENCOUNTERS), node);
  else if (node.type === 'elite') startCombat(pick(ELITE_ENCOUNTERS), node);
  else if (node.type === 'boss') startCombat(['emberking'], node);
  else if (node.type === 'shop') showShop();
  else if (node.type === 'rest') showRest();
  else if (node.type === 'treasure') showTreasure();
  else showEvent();
}

// ---------- combat ----------
function makeEnemy(key, floor) {
  const def = ENEMIES[key];
  const scale = def.boss ? 1 : 1 + Math.max(0, floor - 4) * 0.045;
  const hp = Math.round(ri(def.hp[0], def.hp[1]) * scale);
  return { key, def, name: def.name, face: def.face, hp, maxhp: hp,
           block: 0, str: 0, vuln: 0, weak: 0, poison: 0, intent: null, lastMove: null };
}
function chooseIntent(e) {
  const moves = e.def.moves.filter(m => !(m.k === 'buff' && e.lastMove === 'buff'));
  const total = moves.reduce((s, m) => s + m.w, 0);
  let r = rng() * total;
  for (const m of moves) { r -= m.w; if (r <= 0) { e.intent = m; return; } }
  e.intent = moves[moves.length - 1];
}
function intentLabel(e) {
  const m = e.intent;
  if (!m) return '';
  if (m.k === 'atk') {
    let amt = m.amt + e.str;
    if (e.weak > 0) amt = Math.floor(amt * 0.75);
    return { cls: '', text: `⚔️ ${amt}${m.hits ? ` ×${m.hits}` : ''}` };
  }
  if (m.k === 'block') return { cls: 'calm', text: `🛡️ Block ${m.amt}` };
  if (m.k === 'buff') return { cls: 'buff', text: `⬆️ +${m.str} Strength` };
  if (m.k === 'debuff') return { cls: 'buff', text: m.weak ? `🌫️ Weak ${m.weak}` : `🎯 Vulnerable ${m.vuln}` };
  if (m.k === 'poison') return { cls: 'buff', text: `☠️ Poison ${m.amt}` };
  if (m.k === 'heal') return { cls: 'calm', text: `💚 Heal ${m.amt}` };
  return { cls: '', text: '…' };
}

function startCombat(keys, node) {
  G.screen = 'combat'; G.selected = null; G.busy = false;
  P = {
    enemies: keys.map(k => makeEnemy(k, node.floor)),
    node, turn: 0, energy: 3, maxEnergy: 3,
    block: 0, str: 0, thorns: 0, vuln: 0, weak: 0, poison: 0, retain: false,
    drawPile: shuffle(G.deck.map(c => ({ ...c }))), hand: [], discard: [], exhaust: [],
  };
  if (hasRelic('warbanner')) P.str += 1;
  if (hasRelic('ironbell')) P.block += 10;
  if (hasRelic('briarheart')) P.thorns += 3;
  if (hasRelic('thorncrown')) { P.thorns += 2; P.block += 6; }
  for (const e of P.enemies) chooseIntent(e);
  const names = P.enemies.map(e => e.name).join(' & ');
  G.log = node.type === 'boss' ? `👑 <b>THE EMBER KING</b> rises from his throne of coals. End him, climber.`
    : node.type === 'elite' ? `💀 Elite! <b>${names}</b> — win a relic.`
    : `⚔️ <b>${names}</b> blocks the stairs. Read the intent, then play your hand.`;
  startTurn(true);
  renderCombat();
}

function startTurn(first = false) {
  P.turn++;
  if (!first) {
    if (!P.retain) P.block = 0;
    if (P.poison > 0) {
      G.hp -= P.poison;
      flashLog(`☠️ Poison bites for <b>${P.poison}</b>.`);
      P.poison = Math.max(0, P.poison - 1);
      if (G.hp <= 0) return gameOver();
    }
    P.vuln = Math.max(0, P.vuln - 1);
    P.weak = Math.max(0, P.weak - 1);
  }
  P.energy = P.maxEnergy
    + (first && (hasRelic('stormcell') || hasRelic('voidpearl')) ? 1 : 0);
  let draw = hasRelic('voidpearl') ? 6 : 5;
  if (first && hasRelic('bloodvial')) draw += 1;
  drawCards(draw);
  renderTop();
}
function drawCards(n) {
  for (let i = 0; i < n; i++) {
    if (!P.drawPile.length) {
      if (!P.discard.length) return;
      P.drawPile = shuffle(P.discard); P.discard = [];
    }
    if (P.hand.length < 10) P.hand.push(P.drawPile.pop());
  }
}

function statusChips(o, isPlayer) {
  const chips = [];
  if (o.str) chips.push(`<span class="status good">💪 ${o.str} Str</span>`);
  if (o.thorns) chips.push(`<span class="status good">🌵 ${o.thorns} Thorns</span>`);
  if (o.vuln) chips.push(`<span class="status bad">🎯 ${o.vuln} Vuln</span>`);
  if (o.weak) chips.push(`<span class="status bad">🌫️ ${o.weak} Weak</span>`);
  if (o.poison) chips.push(`<span class="status bad">☠️ ${o.poison} Poison</span>`);
  if (isPlayer && o.retain) chips.push(`<span class="status good">🏰 Retain</span>`);
  return chips.join('');
}

function renderCombat() {
  const n = P.enemies.length;
  const spread = n === 1 ? [68] : n === 2 ? [58, 82] : [50, 69, 88];
  const targeting = G.selected !== null;
  stage.innerHTML = `<div class="screen" id="combat">
    <div id="arena">
      <div class="backdrop"></div><div class="moon"></div><div class="ridge"></div><div class="ridge front"></div>
      <div id="logline">${G.log}</div>
      <div class="fighter" id="fighter-player" style="left:6%">
        ${P.block > 0 ? `<div class="blockbadge">🛡️ ${P.block}</div>` : ''}
        <div class="art">${G.cls.hero}</div><div class="shadow"></div>
        <div class="name">${G.cls.name}</div>
        <div class="bar hpbar"><i style="width:${clamp(100 * G.hp / G.maxhp, 0, 100)}%"></i>
          <span>${Math.max(0, G.hp)} / ${G.maxhp}</span></div>
        <div class="statuses">${statusChips(P, true)}</div>
      </div>
      ${P.enemies.map((e, i) => {
        const intent = intentLabel(e);
        return `<div class="fighter ${targeting ? 'targetable' : ''}" id="fighter-e${i}"
            style="left:calc(${spread[i]}% - 115px)" ${targeting ? `data-target="${i}"` : ''}
            title="${e.name} — intent: ${intent.text}">
          <div class="intent ${intent.cls}">${intent.text}</div>
          ${e.block > 0 ? `<div class="blockbadge">🛡️ ${e.block}</div>` : ''}
          <div class="art">${e.face}</div><div class="shadow"></div>
          <div class="name">${e.name}</div>
          <div class="bar hpbar"><i style="width:${clamp(100 * e.hp / e.maxhp, 0, 100)}%"></i>
            <span>${Math.max(0, e.hp)} / ${e.maxhp}</span></div>
          <div class="statuses">${statusChips(e, false)}</div>
        </div>`;
      }).join('')}
    </div>
    <div id="handzone">
      <div id="energy"><div class="n">${P.energy}/${P.maxEnergy}</div><div class="t">ENERGY</div></div>
      <div class="pile" id="drawpile" title="Draw pile — click to peek (shuffled)"><div class="n">${P.drawPile.length}</div><div class="t">DRAW</div></div>
      <div id="hand">${P.hand.map((c, i) => {
        const rot = (i - (P.hand.length - 1) / 2) * 4.2;
        return cardHTML(c, { idx: i, rot, key: i + 1,
          playable: CARDS[c.id].cost <= P.energy && !G.busy,
          cls: G.selected === i ? 'sel' : '' });
      }).join('')}</div>
      <div class="pile" id="discardpile" title="Discard pile — click to view"><div class="n">${P.discard.length}</div><div class="t">DISCARD</div></div>
      <button id="endturn" ${G.busy ? 'disabled' : ''}>END TURN ⏭️<br><small style="font-size:13px;font-weight:normal">turn ${P.turn} · key E</small></button>
    </div>
  </div>`;
  document.querySelectorAll('[data-hand]').forEach(el =>
    el.addEventListener('click', () => clickCard(+el.dataset.hand)));
  document.querySelectorAll('[data-target]').forEach(el =>
    el.addEventListener('click', () => {
      const idx = G.selected;
      G.selected = null;
      if (idx !== null) playCard(idx, +el.dataset.target);
    }));
  $('#endturn').addEventListener('click', endTurn);
  $('#drawpile').addEventListener('click', () =>
    showCardList('🂠 Draw Pile', 'Shuffled — order unknown. These are the cards still coming.',
      [...P.drawPile].sort((a, b) => nameOf(a).localeCompare(nameOf(b)))));
  $('#discardpile').addEventListener('click', () =>
    showCardList('🗑️ Discard Pile', 'Reshuffled into your draw pile when it runs out.', P.discard));
}

function floater(fighterId, text, color = '#ffd166') {
  const arena = $('#arena'), f = document.getElementById(fighterId);
  if (!arena || !f) return;
  const d = document.createElement('div');
  d.className = 'floater'; d.textContent = text; d.style.color = color;
  d.style.left = `${f.offsetLeft + f.offsetWidth / 2 - 24 + ri(-26, 26)}px`;
  d.style.top = `${f.offsetTop + 60}px`;
  arena.appendChild(d);
  setTimeout(() => d.remove(), 1100);
}
function shake(fighterId) {
  const f = document.getElementById(fighterId);
  if (f) { f.classList.add('hit'); setTimeout(() => f.classList.remove('hit'), 340); }
}

// Damage to an enemy, through block. Returns HP damage dealt; handles death.
function damageEnemy(e, raw, opts = {}) {
  if (!P.enemies.includes(e)) return 0;
  let amt = raw;
  if (!opts.pierce && e.vuln > 0) amt = Math.floor(amt * 1.5);
  const blocked = Math.min(e.block, amt);
  e.block -= blocked;
  const hpDmg = amt - blocked;
  e.hp -= hpDmg;
  G.damageDealt += hpDmg;
  const idx = P.enemies.indexOf(e);
  if (e.hp <= 0) {
    P.enemies.splice(idx, 1);
    G.kills++;
    sfx.death();
    return hpDmg + 10000;               // kill marker for goldPerKill counting
  }
  return hpDmg;
}
// Damage to the player, through block. Returns HP damage dealt.
function damagePlayer(raw) {
  let amt = raw;
  if (P.vuln > 0) amt = Math.floor(amt * 1.5);
  const blocked = Math.min(P.block, amt);
  P.block -= blocked;
  const hpDmg = amt - blocked;
  G.hp -= hpDmg;
  renderTop();
  return hpDmg;
}

const needsTarget = c => {
  const fx = fxOf(c);
  return !fx.aoe && (fx.dmg || fx.dmgPerBlock || fx.vuln || (fx.weak && !fx.allWeak));
};

function clickCard(i) {
  if (G.busy || G.screen !== 'combat') return;
  const c = P.hand[i];
  if (!c) return;
  if (CARDS[c.id].cost > P.energy) { flashLog('⚡ Not enough <b>Energy</b> for that card.'); sfx.click(); return; }
  if (needsTarget(c) && P.enemies.length > 1) {
    G.selected = G.selected === i ? null : i;
    sfx.card();
    flashLog(G.selected === null ? 'Targeting cancelled.' :
      `🎯 <b>${nameOf(c)}</b> — now click an enemy. <small>(Esc to cancel)</small>`);
    renderCombat();
    return;
  }
  playCard(i, 0);
}

async function playCard(i, targetIdx) {
  const c = P.hand[i];
  if (!c || G.busy) return;
  const def = CARDS[c.id], fx = fxOf(c);
  if (def.cost > P.energy) return;
  G.busy = true; G.selected = null;
  P.energy -= def.cost;
  P.hand.splice(i, 1);
  G.cardsPlayed++;
  sfx.card();
  const target = P.enemies[clamp(targetIdx, 0, P.enemies.length - 1)];
  let kills = 0;
  const hitOne = (e, base) => {
    let dmg = base + P.str;
    if (fx.execute && e.vuln > 0) dmg *= 2;
    if (P.weak > 0) dmg = Math.floor(dmg * 0.75);
    const before = P.enemies.indexOf(e);
    const dealt = damageEnemy(e, Math.max(0, dmg));
    if (dealt >= 10000) { kills++; floater(`fighter-e${before}`, '💀', '#fff'); }
    else { floater(`fighter-e${before}`, `-${dealt}`, dealt >= 16 ? '#ff5964' : '#ffd166'); shake(`fighter-e${before}`); }
    return dealt;
  };
  // self / setup effects first, then the hit lands
  if (fx.selfDmg) { G.hp -= fx.selfDmg; floater('fighter-player', `-${fx.selfDmg}`, '#ff8fa3'); renderTop(); }
  if (fx.block) { P.block += fx.block; sfx.block(); floater('fighter-player', `🛡️+${fx.block}`, '#9fd8ef'); }
  if (fx.str) { P.str += fx.str; sfx.power(); floater('fighter-player', `💪+${fx.str}`, '#b7f0c0'); }
  if (fx.doubleStr) { P.str *= 2; sfx.power(); floater('fighter-player', `💪×2`, '#b7f0c0'); }
  if (fx.thorns) { P.thorns += fx.thorns; floater('fighter-player', `🌵+${fx.thorns}`, '#b7f0c0'); }
  if (fx.retainBlock) { P.retain = true; sfx.power(); }
  if (fx.energy) P.energy += fx.energy;
  if (fx.heal) { healPlayer(fx.heal); floater('fighter-player', `💚+${fx.heal}`, '#8bf0a4'); }
  if (fx.draw) drawCards(fx.draw);
  // statuses
  const statusTargets = fx.aoe || fx.allVuln || fx.allWeak || fx.allPoison ? [...P.enemies] : [target];
  for (const e of statusTargets) {
    if (!e) continue;
    if (fx.vuln || fx.allVuln) e.vuln += fx.vuln || fx.allVuln;
    if (fx.weak || fx.allWeak) e.weak += fx.weak || fx.allWeak;
    if (fx.poison || fx.allPoison) { e.poison += fx.poison || fx.allPoison; sfx.poison(); }
  }
  // damage
  if (fx.dmg || fx.dmgPerBlock) {
    const base = fx.dmgPerBlock ? P.block : fx.dmg;
    const hits = fx.hits || 1;
    for (let h = 0; h < hits; h++) {
      const targets = fx.aoe ? [...P.enemies] : [target];
      for (const e of targets) if (e && P.enemies.includes(e)) hitOne(e, base);
      if (hits > 1 || fx.aoe) { renderCombat(); await sleep(190); }
    }
    if (base >= 14) sfx.bigHit(); else sfx.hit();
  }
  if (fx.goldPerKill && kills) {
    const g = fx.goldPerKill * kills;
    G.gold += g; sfx.coin();
    flashLog(`💀 Soul Harvest: <b>+${g} gold</b>.`);
  } else {
    flashLog(`${def.icon} <b>${nameOf(c)}</b>${kills ? ' — kill!' : ''}`);
  }
  if (fx.exhaust || def.type === 'power') P.exhaust.push(c); else P.discard.push(c);
  G.busy = false;
  renderTop();
  afterAction();
}

// After any action: death, victory, or back to the player's hand.
function afterAction() {
  if (G.hp <= 0) return gameOver();
  if (P && P.enemies.length === 0) return combatWon();
  if (G.screen === 'combat') renderCombat();
}

async function endTurn() {
  if (G.busy || G.screen !== 'combat') return;
  G.busy = true; G.selected = null;
  sfx.turn();
  P.discard.push(...P.hand); P.hand = [];
  flashLog('⏭️ Enemy turn…');
  renderCombat();
  await sleep(420);
  for (const e of [...P.enemies]) {
    if (!P.enemies.includes(e)) continue;
    e.block = 0;                                   // enemy block expires
    if (e.poison > 0) {                            // poison ticks first
      const idx = P.enemies.indexOf(e);
      e.hp -= e.poison; G.damageDealt += e.poison;
      sfx.poison();
      renderCombat();
      floater(`fighter-e${idx}`, `☠️-${e.poison}`, '#a7e08b');
      e.poison = Math.max(0, e.poison - 1);
      await sleep(430);
      if (e.hp <= 0) {
        P.enemies.splice(P.enemies.indexOf(e), 1); G.kills++;
        sfx.death(); renderCombat(); await sleep(300);
        continue;
      }
    }
    const m = e.intent;
    e.lastMove = m.k;
    if (m.k === 'atk') {
      const hits = m.hits || 1;
      for (let h = 0; h < hits; h++) {
        let amt = m.amt + e.str;
        if (e.weak > 0) amt = Math.floor(amt * 0.75);
        const dealt = damagePlayer(Math.max(0, amt));
        if (dealt > 0) sfx.hurt(); else sfx.block();
        renderCombat();
        floater('fighter-player', dealt > 0 ? `-${dealt}` : '🛡️ blocked', dealt > 0 ? '#ff5964' : '#9fd8ef');
        shake('fighter-player');
        if (P.thorns > 0 && P.enemies.includes(e)) {
          const idx = P.enemies.indexOf(e);
          const t = damageEnemy(e, P.thorns, { pierce: true });
          floater(`fighter-e${idx}`, `🌵-${Math.min(t, 999)}`, '#a7e08b');
          renderCombat();
        }
        await sleep(430);
        if (G.hp <= 0) { G.busy = false; return gameOver(); }
        if (!P.enemies.includes(e)) break;
      }
    } else if (m.k === 'block') {
      e.block += m.amt; sfx.block();
      flashLog(`🛡️ <b>${e.name}</b> gains ${m.amt} Block.`);
    } else if (m.k === 'buff') {
      e.str += m.str; sfx.power();
      flashLog(`⬆️ <b>${e.name}</b> gains ${m.str} Strength — kill it faster.`);
    } else if (m.k === 'debuff') {
      if (m.weak) P.weak += m.weak;
      if (m.vuln) P.vuln += m.vuln;
      flashLog(`🌫️ <b>${e.name}</b> ${m.weak ? `weakens you (${m.weak})` : `exposes you (${m.vuln} Vulnerable)`}.`);
    } else if (m.k === 'poison') {
      P.poison += m.amt; sfx.poison();
      flashLog(`☠️ <b>${e.name}</b> poisons you (${m.amt}).`);
    } else if (m.k === 'heal') {
      e.hp = Math.min(e.maxhp, e.hp + m.amt);
      flashLog(`💚 <b>${e.name}</b> heals ${m.amt}.`);
    }
    e.vuln = Math.max(0, e.vuln - 1);
    e.weak = Math.max(0, e.weak - 1);
    chooseIntent(e);
    renderCombat();
    await sleep(380);
  }
  G.busy = false;
  if (P.enemies.length === 0) return combatWon();
  startTurn();
  flashLog(`🃏 Turn ${P.turn} — <b>${P.energy} Energy</b>. ${P.enemies.map(e => `${e.face} ${intentLabel(e).text}`).join(' · ')}`);
  renderCombat();
}

// ---------- rewards ----------
function rollRewardCard(forceRarity) {
  const pool = REWARD_POOL.filter(id => !forceRarity || CARDS[id].rarity === forceRarity);
  if (forceRarity) return inst(pick(pool));
  const r = rng();
  const rarity = r < 0.09 ? 'rare' : r < 0.42 ? 'uncommon' : 'common';
  return inst(pick(REWARD_POOL.filter(id => CARDS[id].rarity === rarity)));
}
function combatWon() {
  G.combatsWon++;
  const node = P.node;
  if (node.type === 'boss') return victory();
  let gold = node.type === 'elite' ? ri(42, 60) : ri(16, 30);
  if (hasRelic('goldtooth')) gold = Math.round(gold * 1.4);
  G.gold += gold;
  let healed = 0;
  if (hasRelic('emberheart')) { healed = 6; healPlayer(6); }
  let relic = null;
  if (node.type === 'elite') relic = gainRelic(randomRelic());
  let potion = null;
  if (rng() < 0.42) {
    potion = pick(Object.keys(POTIONS));
    if (!gainPotion(potion)) potion = null;
  }
  const nChoices = hasRelic('scrylens') ? 4 : 3;
  const choices = [];
  while (choices.length < nChoices) {
    const c = rollRewardCard();
    if (!choices.some(x => x.id === c.id)) choices.push(c);
  }
  G.reward = { gold, healed, relic, potion, choices, elite: node.type === 'elite' };
  sfx.win(); sfx.coin();
  showReward();
}
function panelScreen(html) {
  stage.innerHTML = `<div class="screen">
    <div class="backdrop"></div><div class="moon"></div><div class="ridge"></div><div class="ridge front"></div>
    <div class="panelwrap">${html}</div>
  </div>`;
  renderTop();
}
function showReward() {
  G.screen = 'reward';
  const r = G.reward;
  panelScreen(`<div class="panel">
    <h2>${r.elite ? '💀 ELITE SLAIN' : '⚔️ VICTORY'}</h2>
    <div class="sub lootline">🪙 <b>+${r.gold} gold</b>
      ${r.healed ? ` · ❤️‍🔥 Ember Heart healed <b>${r.healed}</b>` : ''}
      ${r.potion ? ` · ${POTIONS[r.potion].icon} <b>${POTIONS[r.potion].name}</b> potion` : ''}
      ${r.relic ? `<br>✨ Relic won: ${r.relic.icon} <b>${r.relic.name}</b> — ${r.relic.text}` : ''}
    </div>
    <div class="sub">Add <b>one card</b> to your deck (${G.deck.length} cards) — or skip to keep it lean and draw your best cards more often.</div>
    <div class="choices">${r.choices.map((c, i) =>
      `<div data-reward="${i}" title="Add ${nameOf(c)} to your deck">${cardHTML(c, { cls: 'static' })}</div>`).join('')}
    </div>
    <button class="ghostbtn" id="skipreward">Skip — keep the deck lean</button>
  </div>`);
  document.querySelectorAll('[data-reward]').forEach(el =>
    el.addEventListener('click', () => {
      const c = G.reward.choices[+el.dataset.reward];
      G.deck.push(c); sfx.power();
      showMap();
    }));
  $('#skipreward').addEventListener('click', () => { sfx.click(); showMap(); });
}

// ---------- shop / rest / treasure / event ----------
function price(base) { return Math.round(base * (hasRelic('merchantseal') ? 0.75 : 1)); }
function showShop() {
  G.screen = 'shop';
  if (!G.shop || G.shop.floor !== G.floor) {
    const cards = [];
    while (cards.length < 4) {
      const c = rollRewardCard(cards.length === 3 && rng() < 0.6 ? 'rare' : null);
      if (!cards.some(x => x.card.id === c.id))
        cards.push({ card: c, price: price(RARITY_PRICE[CARDS[c.id].rarity] + ri(-6, 10)), sold: false });
    }
    const relicId = randomRelic();
    G.shop = { floor: G.floor, cards, removePrice: price(75), removed: false,
      relic: relicId ? { id: relicId, price: price(165), sold: false } : null,
      potion: { id: pick(Object.keys(POTIONS)), price: price(48), sold: false } };
  }
  const s = G.shop;
  panelScreen(`<div class="panel" style="width:1040px">
    <h2>🛒 THE ASH MARKET</h2>
    <div class="sub">"Everything's slightly burnt. That's how you know it's honest." · You have 🪙 <b>${G.gold}</b></div>
    <div class="shopgrid">
      ${s.cards.map((it, i) => `<div class="shopitem ${it.sold ? 'sold' : ''}">
          <div data-buycard="${i}">${cardHTML(it.card, { cls: 'static' })}</div>
          <div class="price ${G.gold < it.price ? 'cant' : ''}">🪙 ${it.price}</div></div>`).join('')}
    </div>
    <div style="display:flex;gap:14px;justify-content:center;flex-wrap:wrap">
      ${s.relic ? `<button class="choicebtn ${s.relic.sold ? 'sold' : ''}" id="buyrelic" style="min-width:280px">
        ${RELICS[s.relic.id].icon} <b>${RELICS[s.relic.id].name}</b> — 🪙 ${s.relic.price}
        <small>${RELICS[s.relic.id].text}</small></button>` : ''}
      <button class="choicebtn ${s.potion.sold ? 'sold' : ''}" id="buypotion" style="min-width:240px">
        ${POTIONS[s.potion.id].icon} <b>${POTIONS[s.potion.id].name}</b> — 🪙 ${s.potion.price}
        <small>${POTIONS[s.potion.id].text}</small></button>
      <button class="choicebtn ${s.removed ? 'sold' : ''}" id="buyremove" style="min-width:240px">
        🗑️ <b>Card removal</b> — 🪙 ${s.removePrice}
        <small>The smith melts one card out of your deck, forever.</small></button>
    </div>
    <div style="margin-top:18px"><button class="bigbtn" id="leaveshop" style="font-size:19px;padding:11px 40px">Back to the map 🗺️</button></div>
  </div>`);
  document.querySelectorAll('[data-buycard]').forEach(el =>
    el.addEventListener('click', () => {
      const it = s.cards[+el.dataset.buycard];
      if (it.sold || G.gold < it.price) { sfx.click(); return; }
      G.gold -= it.price; it.sold = true; G.deck.push(it.card); sfx.coin(); showShop();
    }));
  const br = $('#buyrelic');
  if (br) br.addEventListener('click', () => {
    if (s.relic.sold || G.gold < s.relic.price) return;
    G.gold -= s.relic.price; s.relic.sold = true; gainRelic(s.relic.id); sfx.coin(); showShop();
  });
  $('#buypotion').addEventListener('click', () => {
    if (s.potion.sold || G.gold < s.potion.price) return;
    if (!gainPotion(s.potion.id)) { flashLog('Potion belt full.'); return; }
    G.gold -= s.potion.price; s.potion.sold = true; sfx.coin(); showShop();
  });
  $('#buyremove').addEventListener('click', () => {
    if (s.removed || G.gold < s.removePrice) return;
    chooseDeckCard('🗑️ Melt a card', 'Pick a card to remove from your deck forever.', c => {
      G.gold -= s.removePrice; s.removed = true;
      G.deck = G.deck.filter(x => x.uid !== c.uid);
      sfx.coin(); showShop();
    });
  });
  $('#leaveshop').addEventListener('click', () => { sfx.click(); showMap(); });
}

function showRest() {
  G.screen = 'rest';
  const pct = hasRelic('starcompass') ? 45 : 30;
  const healAmt = Math.round(G.maxhp * pct / 100);
  const upgradable = G.deck.some(c => !c.up);
  panelScreen(`<div class="panel">
    <h2>🏕️ REST SITE</h2>
    <div class="sub">A fire that doesn't burn you. Rare, up here. Choose one — the tower won't wait.</div>
    <div style="display:flex;gap:16px;justify-content:center;margin-top:20px;flex-wrap:wrap">
      <button class="choicebtn" id="restheal">🔥 <b>Rest</b><small>Heal ${healAmt} HP (${pct}% of max). Now: ${G.hp}/${G.maxhp}.</small></button>
      <button class="choicebtn" id="restupgrade" ${upgradable ? '' : 'disabled style="opacity:.4"'}>
        🔨 <b>Smith</b><small>Upgrade a card in your deck — stronger numbers, forever.</small></button>
    </div>
  </div>`);
  $('#restheal').addEventListener('click', () => { healPlayer(healAmt); sfx.power(); showMap(); });
  $('#restupgrade').addEventListener('click', () =>
    chooseDeckCard('🔨 Upgrade a card', 'Upgraded cards hit harder, block more, draw deeper.', c => {
      c.up = true; sfx.power(); showMap();
    }, c => !c.up));
}

function showTreasure() {
  G.screen = 'treasure';
  const gold = ri(55, 95);
  G.gold += gold;
  const relic = gainRelic(randomRelic());
  sfx.coin(); sfx.power();
  panelScreen(`<div class="panel">
    <h2>🎁 TREASURE</h2>
    <div class="sub lootline">A climber who didn't make it left this behind.<br>
      🪙 <b>+${gold} gold</b>${relic ? `<br>✨ ${relic.icon} <b>${relic.name}</b> — ${relic.text}` : ''}</div>
    <div style="margin-top:20px"><button class="bigbtn" id="treasureok" style="font-size:19px;padding:11px 40px">Take it and climb 🗺️</button></div>
  </div>`);
  $('#treasureok').addEventListener('click', () => { sfx.click(); showMap(); });
}

function showEvent() {
  G.screen = 'event';
  const ev = pick(EVENTS);
  G.event = ev;
  panelScreen(`<div class="panel" style="max-width:760px">
    <h2>${ev.icon} ${ev.title}</h2>
    <div class="sub" style="font-size:19px">${ev.text}</div>
    <div style="display:flex;flex-direction:column;gap:12px;align-items:center;margin-top:20px">
      ${ev.choices.map((c, i) => `<button class="choicebtn" data-ev="${i}" style="width:520px">
        <b>${c.label}</b><small>${c.sub}</small></button>`).join('')}
    </div>
  </div>`);
  document.querySelectorAll('[data-ev]').forEach(el =>
    el.addEventListener('click', () => resolveEvent(ev.choices[+el.dataset.ev])));
}
function resolveEvent(choice) {
  const fx = choice.fx;
  if (fx.gold && fx.gold < 0 && G.gold < -fx.gold) { sfx.click(); return; }
  const notes = [];
  if (fx.gold) { G.gold += fx.gold; notes.push(`🪙 ${fx.gold > 0 ? '+' : ''}${fx.gold} gold`); }
  if (fx.hp) { G.hp += fx.hp; notes.push(`❤️ ${fx.hp > 0 ? '+' : ''}${fx.hp} HP`); }
  if (fx.heal) { healPlayer(fx.heal); notes.push(`💚 healed ${fx.heal}`); }
  if (fx.healPct) { const n = Math.round(G.maxhp * fx.healPct / 100); healPlayer(n); notes.push(`💚 healed ${n}`); }
  if (fx.maxhp) { G.maxhp += fx.maxhp; G.hp += fx.maxhp; notes.push(`❤️ +${fx.maxhp} Max HP`); }
  if (fx.relic) { const r = gainRelic(randomRelic()); if (r) notes.push(`✨ ${r.icon} ${r.name}`); }
  if (fx.potion) { const p = pick(Object.keys(POTIONS)); if (gainPotion(p)) notes.push(`${POTIONS[p].icon} ${POTIONS[p].name}`); }
  if (fx.rareCard) { const c = rollRewardCard('rare'); G.deck.push(c); notes.push(`🃏 ${nameOf(c)} added`); }
  if (fx.uncommonCard) { const c = rollRewardCard('uncommon'); G.deck.push(c); notes.push(`🃏 ${nameOf(c)} added`); }
  if (fx.upgradeRandom) {
    const pool = G.deck.filter(c => !c.up);
    if (pool.length) { const c = pick(pool); c.up = true; notes.push(`🔨 ${nameOf(c)} upgraded`); }
  }
  if (fx.gamble) {
    if (G.gold < fx.gamble) { sfx.click(); return; }
    if (rng() < 0.5) { G.gold += 140 - fx.gamble; notes.push('🎲 You win! 🪙 +140 gold'); sfx.coin(); }
    else { G.gold -= fx.gamble; notes.push('🎲 The ghost collects. 🪙 −50 gold'); }
  }
  renderTop();
  if (G.hp <= 0) return gameOver();
  const finish = () => {
    panelScreen(`<div class="panel" style="max-width:680px">
      <h2>${G.event.icon} ${choice.label}</h2>
      <div class="sub lootline">${notes.join(' · ') || 'Nothing happens. The tower shrugs.'}</div>
      <div style="margin-top:20px"><button class="bigbtn" id="evok" style="font-size:19px;padding:11px 40px">Climb on 🗺️</button></div>
    </div>`);
    $('#evok').addEventListener('click', () => { sfx.click(); showMap(); });
  };
  if (fx.upgradeChoice)
    return chooseDeckCard('🔨 Upgrade a card', 'The forge breathes. Choose.', c => { c.up = true; notes.push(`🔨 ${nameOf(c)}`); finish(); }, c => !c.up);
  if (fx.removeCard)
    return chooseDeckCard('🗑️ Remove a card', 'Choose a card to leave behind forever.', c => {
      G.deck = G.deck.filter(x => x.uid !== c.uid); notes.push(`🗑️ ${nameOf(c)} removed`); finish();
    });
  sfx.power();
  finish();
}

// ---------- run end ----------
function score() {
  return G.floor * 120 + G.kills * 30 + G.combatsWon * 60 + G.gold + Math.max(0, G.hp) * 4
    + G.relics.length * 45 + G.deck.filter(c => c.up).length * 25;
}
function endScreen(won) {
  G.screen = 'end';
  const s = score() + (won ? 1000 : 0);
  const best = Math.max(s, +(localStorage.getItem('emberfall-best') || 0));
  localStorage.setItem('emberfall-best', best);
  if (won) localStorage.setItem('emberfall-wins', +(localStorage.getItem('emberfall-wins') || 0) + 1);
  panelScreen(`<div class="panel endscreen" style="max-width:820px">
    <h2>${won ? '👑 THE KING IS DEAD' : '💀 THE TOWER CLAIMS YOU'}</h2>
    <div class="sub" style="font-size:19px">${won
      ? `The Ember King crumbles to warm ash. Dawn, for the first time in a century, reaches the top floor.<br><b>${G.cls.name}</b> walks down a free ${G.cls.id === 'thornwarden' ? 'warden' : 'climber'} — seed ${G.seed}.`
      : `<b>${G.cls.name}</b> fell on floor ${G.floor} of 12. Somewhere above, the King is still warm.<br>The next seed deals a different tower.`}</div>
    <div class="stats">
      <span><b>${s}</b>score</span><span><b>${G.floor}/12</b>floor</span>
      <span><b>${G.kills}</b>kills</span><span><b>${G.deck.length}</b>cards</span>
      <span><b>${G.relics.length}</b>relics</span><span><b>${best}</b>best</span>
    </div>
    <div class="deckmini" style="justify-content:center">
      ${[...G.deck].sort((a, b) => nameOf(a).localeCompare(nameOf(b)))
        .map(c => `<span class="chip ${c.up ? 'up' : ''}">${CARDS[c.id].icon} ${nameOf(c)}</span>`).join('')}
    </div>
    <div style="margin-top:24px;display:flex;gap:14px;justify-content:center">
      <button class="bigbtn" id="again" style="font-size:20px;padding:13px 42px">🔁 NEW RUN</button>
      <button class="ghostbtn" id="totitle">Change class</button>
    </div>
  </div>`);
  $('#again').addEventListener('click', () => {
    sfx.power();
    newRun(G.cls, Date.now() % 1000000000);
    showMap();
  });
  $('#totitle').addEventListener('click', () => { sfx.click(); showTitle(); });
}
function gameOver() { sfx.lose(); endScreen(false); }
function victory() { sfx.win(); G.floor = 12; endScreen(true); }

// ---------- modals ----------
function closeModal() { $('#modal').classList.add('hidden'); $('#modal').innerHTML = ''; }
function showCardList(title, sub, cards) {
  const m = $('#modal');
  m.innerHTML = `<div class="box"><h2>${title}</h2><div class="sub">${sub} (${cards.length} cards)</div>
    <div class="deckgrid">${cards.map(c => cardHTML(c, { cls: 'static' })).join('') ||
      '<div style="color:var(--dim)">Empty.</div>'}</div>
    <button class="ghostbtn" id="modalclose" style="margin-top:16px">Close (Esc)</button></div>`;
  m.classList.remove('hidden');
  $('#modalclose').addEventListener('click', closeModal);
  m.onclick = e => { if (e.target === m) closeModal(); };
}
function chooseDeckCard(title, sub, onPick, filter = () => true) {
  const m = $('#modal');
  const cards = G.deck.filter(filter);
  m.innerHTML = `<div class="box"><h2>${title}</h2><div class="sub">${sub}</div>
    <div class="deckgrid">${cards.map(c =>
      `<div data-pick="${c.uid}">${cardHTML(c, { cls: 'static' })}</div>`).join('')}</div>
    <button class="ghostbtn" id="modalclose" style="margin-top:16px">Cancel</button></div>`;
  m.classList.remove('hidden');
  document.querySelectorAll('[data-pick]').forEach(el =>
    el.addEventListener('click', () => {
      const c = G.deck.find(x => x.uid === +el.dataset.pick);
      closeModal();
      if (c) onPick(c);
    }));
  $('#modalclose').addEventListener('click', () => { closeModal(); renderTop(); });
}

// ---------- input, ambience, boot ----------
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (!$('#modal').classList.contains('hidden')) return closeModal();
    if (G && G.selected !== null) { G.selected = null; renderCombat(); }
    return;
  }
  if (!G) return;
  const k = e.key.toLowerCase();
  if (k === 'm') return toggleMute();
  if (k === 'd' && G.screen !== 'title') return showCardList('🂠 Your Deck',
    'Every card you own. A lean deck draws its best cards more often.',
    [...G.deck].sort((a, b) => nameOf(a).localeCompare(nameOf(b))));
  if (G.screen !== 'combat' || G.busy) return;
  if (k === 'e' || k === ' ') { e.preventDefault(); endTurn(); }
  const n = parseInt(k, 10);
  if (n >= 1 && n <= 9 && P.hand[n - 1]) clickCard(n - 1);
});
function toggleMute() {
  setMuted(!isMuted());
  $('#mutebtn').textContent = isMuted() ? '🔇' : '🔊';
  if (!isMuted()) startPad();
}
$('#mutebtn').addEventListener('click', toggleMute);
$('#deckbtn').addEventListener('click', () => {
  if (G) showCardList('🂠 Your Deck', 'Every card you own. A lean deck draws its best cards more often.',
    [...G.deck].sort((a, b) => nameOf(a).localeCompare(nameOf(b))));
});

// Drifting embers over every screen.
(function embers() {
  const cv = $('#embers'), cx = cv.getContext('2d');
  let W, H;
  const resize = () => { W = cv.width = innerWidth; H = cv.height = innerHeight; };
  resize(); addEventListener('resize', resize);
  const parts = Array.from({ length: 70 }, () => ({
    x: Math.random(), y: Math.random(), r: 0.8 + Math.random() * 2.2,
    v: 0.0004 + Math.random() * 0.0011, sway: Math.random() * Math.PI * 2,
  }));
  (function frame(t) {
    cx.clearRect(0, 0, W, H);
    for (const p of parts) {
      p.y -= p.v;
      if (p.y < -0.02) { p.y = 1.02; p.x = Math.random(); }
      const x = (p.x + Math.sin(t / 1600 + p.sway) * 0.008) * W;
      cx.beginPath();
      cx.arc(x, p.y * H, p.r, 0, Math.PI * 2);
      cx.fillStyle = 'rgba(255,150,70,0.55)';
      cx.shadowColor = 'rgba(255,122,60,0.9)';
      cx.shadowBlur = 8;
      cx.fill();
    }
    requestAnimationFrame(frame);
  })(0);
})();

// Screenshot / demo states: ?shot=combat|map|reward renders a rich mid-run moment.
function shotSetup(kind) {
  newRun(CLASSES[0], 20261213);
  G.deck.push(inst('emberstorm', true), inst('expose'), inst('aegis'), inst('twinFangs'),
              inst('heavyblade'), inst('bloodpact'), inst('kindle', true), inst('shatter'));
  gainRelic('warbanner', true); gainRelic('ironbell', true); gainRelic('goldtooth', true);
  G.gold = 214; G.hp = 61; G.kills = 9; G.combatsWon = 6; G.cardsPlayed = 47; G.damageDealt = 312;
  G.potions = ['fire', 'heal', null];
  if (kind === 'map') {
    let node = G.map[0][0];
    for (let f = 0; f < 4; f++) {
      G.visited.add(node.id); G.pos = node.id; G.floor = node.floor;
      node = nodeById(node.next[0]);
    }
    G.floor = 4;
    showMap();
  } else if (kind === 'reward') {
    G.floor = 7;
    G.reward = { gold: 58, healed: 6, relic: RELICS.thorncrown, potion: 'strength', elite: true,
      choices: [inst('cataclysm'), inst('phoenix'), inst('timewarp')] };
    gainRelic('thorncrown', true);
    showReward();
  } else {
    G.floor = 7;
    const node = { type: 'elite', floor: 7 };
    startCombat(['knight', 'widow'], node);
    P.block = 14; P.str = 2; P.thorns = 2;
    P.enemies[0].vuln = 2; P.enemies[0].hp = 41; P.enemies[0].block = 8;
    P.enemies[1].poison = 5; P.enemies[1].weak = 1; P.enemies[1].hp = 33;
    P.hand = [inst('heavyblade'), inst('expose'), inst('aegis'),
              inst('emberstorm', true), inst('zap')];
    P.drawPile = G.deck.slice(0, 8).map(c => ({ ...c }));
    P.discard = G.deck.slice(8, 13).map(c => ({ ...c }));
    P.energy = 3; P.turn = 3;
    G.log = '💀 Elite! <b>Hollow Knight & Cinder Widow</b> — the Knight winds up for <b>15</b>. Block, expose, burn.';
    renderTop();
    renderCombat();
  }
}

const shot = new URLSearchParams(location.search).get('shot');
if (shot) shotSetup(shot);
else showTitle();
