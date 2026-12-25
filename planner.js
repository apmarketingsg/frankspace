'use strict';

/* ---------- Reference data ---------- */

const PROPERTY = {
  HDB: {
    label: 'HDB flat',
    hint: 'Public housing',
    subtypes: [
      { id: 'BTO', label: 'BTO', hint: 'New flat, just collecting keys' },
      { id: 'Resale', label: 'Resale', hint: 'Bought from a previous owner' },
      { id: 'Existing', label: 'Existing home', hint: 'A flat you already live in' },
    ],
  },
  Condo: {
    label: 'Condominium',
    hint: 'Private apartment',
    subtypes: [
      { id: 'TOP', label: 'Newly TOP', hint: 'New unit, just handed over' },
      { id: 'Existing', label: 'Existing home', hint: 'Resale, or a unit you live in' },
    ],
  },
};

// Each option later maps to how flooring is priced:
// bare = lay new, new/good = keep or overlay, worn = hack and replace.
const FINISHES = {
  bare: { label: 'Bare floors in living and bedrooms', hint: 'No flooring laid yet. Common in BTO flats taken without the optional flooring package.' },
  new: { label: 'New, unused finishes', hint: 'Floors and tiles as handed over, which you may keep or build on.' },
  good: { label: 'Existing finishes in good condition', hint: 'Can often be kept, or overlaid instead of removed.' },
  worn: { label: 'Existing finishes worn or dated', hint: 'Likely to be hacked and replaced, which adds removal work and cost.' },
  mix: { label: 'A mix of finished and bare areas', hint: 'Some rooms done, others not. We will go room by room in a later step.' },
  unsure: { label: 'Not sure', hint: 'That is fine. We will confirm it on the site visit.' },
};
// Only a BTO can have bare floors, so "bare" and "mix" (some rooms bare) are offered for BTO alone.
const FINISHES_FOR = {
  'HDB:BTO': ['bare', 'new', 'mix', 'unsure'],
  'HDB:Resale': ['good', 'worn', 'unsure'],
  'HDB:Existing': ['good', 'worn', 'unsure'],
  'Condo:TOP': ['new', 'unsure'],
  'Condo:Existing': ['good', 'worn', 'unsure'],
};

const ROOM_TYPES = [
  'Living & dining', 'Master bedroom', 'Bedroom', 'Kitchen', 'Master bathroom', 'Bathroom',
  'Study', 'Balcony', 'Service yard', 'Household shelter', 'Store room', 'Utility room', 'A/C ledge', 'Other',
];

const API_URL = '/api/read-floorplan';
const MAX_PDF_BYTES = 3 * 1024 * 1024;     // keeps the request under Vercel's 4.5 MB body limit
const MAX_IMAGE_EDGE = 2400;               // images are scaled down to this before sending
const STORE_KEY = 'frankspace-planner-v1';
const SQFT_PER_SQM = 10.7639;

/* ---------- State ---------- */

const blank = () => ({
  property: null, subtype: null, finish: null, budget: '',
  unitSize: '', unitMeasure: null,   // unitMeasure: 'sqft' | 'sqm'
  readWithSqm: null,                  // unit size (sqm) used for the last AI read
  plan: null,            // { name, type, size }
  planThumb: null,       // compressed image of the plan (first page for PDFs), kept for reference
  rooms: [],             // { id, type, name, sqm, source: 'ai' | 'manual', basis, confidence }
  aiNotes: '',
  step: 0,
  reno: [], renoSeed: '',   // rooms chosen for renovation (step 2)
  items: {},               // 'roomId|itemId' -> { on, grade, condition }
  styles: {},              // roomId -> theme id
  activeRoom: null,
  quoteRef: null,
  locked: null,          // { ref, at } once the quote is submitted; the planner is then read-only
  lockedPrices: null,    // prices at submission, so a locked plan does not move with later rate changes
});
let state;
try { state = { ...blank(), ...JSON.parse(localStorage.getItem(STORE_KEY) || '{}') }; } catch { state = blank(); }
// A plan saved before the finish options changed may hold one this home type no longer offers.
if (state.finish && !(FINISHES_FOR[`${state.property}:${state.subtype}`] || []).includes(state.finish)) { state.finish = null; state.step = 0; }

let planFile = null;        // the File object, kept in memory only
let planPreviewUrl = null;
let pendingThumb = null; // preview of an upload that the reader has not yet accepted
let reading = false;
let status = { text: '', kind: '' };

const save = () => {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch {
    // Storage full: keep everything except the plan image, which stays in memory for this visit.
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ ...state, planThumb: null })); } catch { /* storage blocked */ }
  }
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => (n == null || !Number.isFinite(n) ? 'S$...' : 'S$' + Math.round(n).toLocaleString('en-SG'));
const unitSqm = () => {
  const v = Number(state.unitSize);
  if (!v) return null;
  return Math.round((state.unitMeasure === 'sqm' ? v : v / SQFT_PER_SQM) * 10) / 10;
};
const uid = () => Math.random().toString(36).slice(2, 9);
const fmtSize = (b) => (b > 1024 * 1024 ? (b / 1024 / 1024).toFixed(1) + ' MB' : Math.round(b / 1024) + ' KB');

/* ---------- Icons ---------- */

const ICON = {
  HDB: '<svg class="tile-icon" viewBox="0 0 40 40" aria-hidden="true"><path d="M8 36V8h16v28M24 16h8v20M4 36h32M12 13h3M17 13h3M12 19h3M17 19h3M12 25h3M17 25h3M28 21h1M28 27h1" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  Condo: '<svg class="tile-icon" viewBox="0 0 40 40" aria-hidden="true"><path d="M10 36V6h20v30M4 36h32M15 11h3M22 11h3M15 17h3M22 17h3M15 23h3M22 23h3M17 36v-6h6v6" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M6 36v-8l4-2M34 36v-8l-4-2" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/></svg>',
  upload: '<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M20 26V8m0 0-7 7m7-7 7 7M8 26v4a4 4 0 0 0 4 4h16a4 4 0 0 0 4-4v-4" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

/* ---------- Rendering ---------- */

function propertyPanel() {
  const sub = state.property ? PROPERTY[state.property] : null;
  return `
  <section class="panel">
    <h2>Is your home an HDB flat or a condo?</h2>
    <p class="panel-hint">This sets the rules we work within, such as permits and approvals, and the rooms you are likely to have.</p>
    <div class="tiles">
      ${Object.entries(PROPERTY).map(([id, p]) => `
        <button type="button" class="tile ${state.property === id ? 'selected' : ''}" data-action="property" data-value="${id}" aria-pressed="${state.property === id}">
          ${ICON[id]}<strong>${p.label}</strong><small>${p.hint}</small>
        </button>`).join('')}
    </div>
    ${sub ? `
    <div class="subtype">
      <p class="subtype-label">Which best describes it?</p>
      <div class="tiles ${sub.subtypes.length === 3 ? 'three' : ''}">
        ${sub.subtypes.map((s) => `
          <button type="button" class="tile ${state.subtype === s.id ? 'selected' : ''}" data-action="subtype" data-value="${s.id}" aria-pressed="${state.subtype === s.id}">
            <strong>${s.label}</strong><small>${s.hint}</small>
          </button>`).join('')}
      </div>
    </div>` : ''}
  </section>`;
}

function finishesPanel() {
  const key = `${state.property}:${state.subtype}`;
  const options = FINISHES_FOR[key];
  if (!options) return '';
  return `
  <section class="panel">
    <h2>What are the floors and finishes like today?</h2>
    <p class="panel-hint">This tells us whether floors need laying, can be overlaid, or have to be removed first. It is one of the biggest swings in cost.</p>
    <div class="finish-list" role="radiogroup" aria-label="Current finishes">
      ${options.map((id) => `
        <button type="button" role="radio" aria-checked="${state.finish === id}" class="tile ${state.finish === id ? 'selected' : ''}" data-action="finish" data-value="${id}">
          <span class="radio-dot"></span>
          <span><strong class="small">${FINISHES[id].label}</strong><small>${FINISHES[id].hint}</small></span>
        </button>`).join('')}
    </div>
  </section>`;
}

function budgetPanel() {
  const v = state.budget ? Number(state.budget).toLocaleString('en-SG') : '';
  return `
  <section class="panel">
    <h2>Reference budget <span class="optional">Optional</span></h2>
    <p class="panel-hint">The total you would like to spend. We use it to show how your choices compare as you plan, and you can change it at any time.</p>
    <label class="money-input">
      <span>S$</span>
      <input type="text" inputmode="numeric" id="budget" placeholder="e.g. 60,000" value="${v}" aria-label="Reference budget in Singapore dollars">
    </label>
  </section>`;
}

function unitSizePanel() {
  const m = state.unitMeasure || (state.property === 'HDB' ? 'sqm' : 'sqft');
  const other = unitSqm() ? (m === 'sqft' ? `About ${unitSqm()} sqm` : `About ${Math.round(unitSqm() * SQFT_PER_SQM).toLocaleString('en-SG')} sq ft`) : '';
  return `
  <section class="panel">
    <h2>Unit size <span class="optional">Recommended</span></h2>
    <p class="panel-hint">You will find it on your sales brochure, option to purchase or HDB letter. Most floor plans do not print room sizes, so we use this to estimate the size of each room.</p>
    <div class="unit-size">
      <input type="text" inputmode="decimal" id="unit-size" class="input" placeholder="${m === 'sqft' ? 'e.g. 925' : 'e.g. 90'}" value="${esc(state.unitSize)}" aria-label="Unit size">
      <div class="seg" role="group" aria-label="Unit of measurement">
        <button type="button" class="${m === 'sqft' ? 'on' : ''}" data-action="measure" data-value="sqft" aria-pressed="${m === 'sqft'}">sq ft</button>
        <button type="button" class="${m === 'sqm' ? 'on' : ''}" data-action="measure" data-value="sqm" aria-pressed="${m === 'sqm'}">sqm</button>
      </div>
      <span class="unit-convert" id="unit-convert">${other}</span>
    </div>
  </section>`;
}

function roomRow(r) {
  const sqft = r.sqm ? Math.round(r.sqm * SQFT_PER_SQM).toLocaleString('en-SG') + ' sq ft' : '';
  const FLAGS = {
    printed: ['', 'Read from plan'],
    proportional: ['', 'Estimated from unit size'],
    guess: ['low', 'AI estimate, please check'],
    none: ['low', 'Size not shown, please add'],
    edited: ['', 'Edited by you'],
  };
  const [cls, text] = FLAGS[r.basis] || FLAGS.guess;
  const flag = r.source === 'ai' ? `<span class="ai-flag ${cls}">${text}</span>` : '';
  return `
  <div class="room-row" data-id="${r.id}">
    <select class="input" data-field="type" aria-label="Room type">
      ${ROOM_TYPES.map((t) => `<option ${r.type === t ? 'selected' : ''}>${t}</option>`).join('')}
    </select>
    <div>
      <input class="input" data-field="name" value="${esc(r.name)}" placeholder="Label, e.g. Bedroom 2" aria-label="Room label">
      ${flag}
    </div>
    <div class="size-cell">
      <input class="input" data-field="sqm" type="number" min="0" step="0.1" value="${r.sqm ?? ''}" placeholder="Size" aria-label="Size in square metres">
      <span class="unit">sqm</span>
      <span class="sqft">${sqft}</span>
    </div>
    <button type="button" class="remove-btn" data-action="remove-room" aria-label="Remove room">&times;</button>
  </div>`;
}

function roomsBlock() {
  if (!state.plan) return '';
  const total = state.rooms.reduce((a, r) => a + (Number(r.sqm) || 0), 0);
  const fromAi = state.rooms.some((r) => r.source === 'ai');
  return `
  <div class="rooms">
    <h3>Spaces on your plan</h3>
    <p class="panel-hint">${fromAi
      ? 'Here is what we read from your plan. Please check each room and size, and correct anything that looks wrong.'
      : 'Add the rooms on your plan and their rough sizes if you know them. You can also leave this for the next step.'}</p>
    ${state.rooms.length ? `
      <div class="room-row room-head"><span>Room type</span><span>Label</span><span>Size</span><span></span></div>
      ${state.rooms.map(roomRow).join('')}` : ''}
    <div class="rooms-foot">
      <button type="button" class="btn btn-small btn-outline" data-action="add-room">+ Add a room</button>
      ${total ? `<span class="rooms-total">Rooms add up to ${total.toFixed(1)} sqm${unitSqm() ? ` of your ${unitSqm()} sqm unit` : ` (${Math.round(total * SQFT_PER_SQM).toLocaleString('en-SG')} sq ft)`}</span>` : ''}
    </div>
    ${fromAi && planFile && unitSqm() !== state.readWithSqm ? '<p class="status warn">You have changed the unit size. Press "Read my floor plan again" to update the room sizes.</p>' : ''}
    ${state.aiNotes ? `<div class="ai-notes"><strong>Notes from the plan reader:</strong> ${esc(state.aiNotes)}</div>` : ''}
  </div>`;
}

function floorPlanPanel() {
  let fileBlock;
  if (!state.plan) {
    fileBlock = `
      <label class="dropzone" id="dropzone">
        ${ICON.upload}
        <strong>Upload your floor plan</strong>
        <small>Image (JPG, PNG) or PDF. Drag it here or click to choose.</small>
        <input type="file" id="plan-input" accept="image/jpeg,image/png,image/webp,application/pdf" hidden>
      </label>`;
  } else {
    const src = state.planThumb || pendingThumb || (state.plan.type !== 'application/pdf' ? planPreviewUrl : null);
    const preview = src
      ? `<div class="preview"><img src="${src}" alt="Your uploaded floor plan"></div>`
      : (planFile ? '<p class="status info">Preparing a preview...</p>' : '');
    fileBlock = `
      <div class="file-row">
        <span class="file-name">${esc(state.plan.name)}<small>${fmtSize(state.plan.size)}${planFile ? '' : ' · upload again to read it again'}</small></span>
        <button type="button" class="link-btn" data-action="remove-plan">Remove</button>
      </div>
      ${preview}
      ${planFile ? `
      <div class="read-row">
        ${reading || state.rooms.some((r) => r.source === 'ai') ? '' : '<p class="read-next">Next step: press the button below so our AI can read your plan.</p>'}
        <button type="button" class="btn btn-read-plan ${reading || state.rooms.some((r) => r.source === 'ai') ? '' : 'is-new'}" data-action="read-plan" ${reading ? 'disabled' : ''}>
          ${reading ? '<span class="spinner"></span>Reading your plan...' : (state.rooms.some((r) => r.source === 'ai') ? 'Read my floor plan again' : 'Read my floor plan')}
        </button>
      </div>` : ''}`;
  }
  return `
  <section class="panel">
    <h2>Floor plan <span class="optional">Optional</span></h2>
    <p class="panel-hint">Upload your plan and our AI will pick out each room and estimate its size. It saves typing, but it can make mistakes, so you will be able to check and correct everything.</p>
    ${fileBlock}
    ${status.text ? `<p class="status ${status.kind}" role="status">${esc(status.text)}</p>` : ''}
    ${roomsBlock()}
  </section>`;
}

/* ---------- Steps 2 to 6 ---------- */

const STEPS = [
  ['Your home', "Let's start with your home.", 'Tell us what kind of home you have and what it is like today. This shapes the rooms, works and prices you will see next.'],
  ['Rooms', 'Choose the rooms to renovate.', 'Tap each room you want us to work on. Spaces we cannot price online are priced after our site visit.'],
  ['Scope of works', 'Choose the works, room by room.', 'Pick what you want done in each room and the quality level. Open any item to see exactly what is included.'],
  ['Design & materials', 'Pick a look for each room.', 'Choose a design theme for each room. It guides our designer and does not change your estimate.'],
  ['Budget allocation', 'See where your budget goes.', 'Here is how your plan spreads across your rooms, and how it compares with the budget you set.'],
  ['Your quote', 'Your plan, all in one place.', 'Submit your quote to us for a discount. We will call you to talk it through.'],
];

const step1Ready = () => Boolean(state.property && state.subtype && state.finish);
const catOf = (room) => (room.id === 'home' ? 'home' : ROOM_CATEGORY[room.type] || null);
const roomItems = (room) => CATALOGUE[catOf(room)] || [];
// "To lay new" needs a bare floor. Only a BTO hands over bare floors, and only in the living room
// and bedrooms (HDB tiles kitchens, bathrooms and balconies), so every other floor starts from
// overlay or hack and replace.
const LAY_NEW = 0;
const canLayNew = (row) => state.property === 'HDB' && state.subtype === 'BTO'
  && ['bare', 'mix', 'unsure'].includes(state.finish) && meta(row).measure === 'floor' && !meta(row).wet;
const condChoices = (row) => condOptions(row).map((_, i) => i).filter((i) => i !== LAY_NEW || canLayNew(row));
const defaultCondition = (row) => {
  const c = ({ bare: 0, new: 1, good: 1, worn: 2 }[state.finish] ?? 0);
  return condChoices(row).includes(c) ? c : 1;
};
const themeOf = (id) => THEMES.find((t) => t.id === id) || THEMES[0];
const swatch = (t) => (t.image
  ? `<img class="swatch" src="${esc(t.image)}" alt="" loading="lazy">`
  : `<span class="swatch" style="background:linear-gradient(135deg, ${t.colours[0]}, ${t.colours[1]})" aria-hidden="true"></span>`);

// Rooms for step 2 come from the floor plan if one was read, otherwise a standard layout.
function seedKey() {
  return state.rooms.length ? 'plan:' + state.rooms.map((r) => `${r.id}/${r.type}/${r.name}`).join(',') : 'default:' + state.property;
}
function syncRenoRooms() {
  const key = seedKey();
  if (state.renoSeed === key && state.reno.length) return;
  state.renoSeed = key;
  if (state.rooms.length) {
    state.reno = state.rooms.map((r) => ({
      id: r.id, type: r.type, name: r.name || r.type, sqm: r.sqm, on: Boolean(ROOM_CATEGORY[r.type]),
    }));
  } else {
    let bedroom = 1;
    state.reno = (DEFAULT_ROOMS[state.property] || DEFAULT_ROOMS.HDB).map((type, i) => ({
      id: 'd' + i, type, name: type === 'Bedroom' ? `Bedroom ${++bedroom}` : type, sqm: null,
      on: ['Living & dining', 'Kitchen'].includes(type),
    }));
  }
  save();
}
const chosenRooms = () => state.reno.filter((r) => r.on && catOf(r));
// Whole-home works (such as post-renovation cleaning) sit after the rooms.
const HOME = { id: 'home', type: 'Whole home', name: 'Whole home', sqm: null, on: true };
const isHome = (r) => r.id === HOME.id;
const withHome = () => (chosenRooms().length ? [...chosenRooms(), HOME] : []);
const findRoom = (id) => (id === HOME.id ? HOME : state.reno.find((r) => r.id === id));
const siteVisitRooms = () => state.reno.filter((r) => r.on && !catOf(r));

const itemKey = (room, row) => room.id + '|' + row[0];
const isChoice = (row) => row[3] === 'choice';
const optionsOf = (row) => row[2] || [];
const cheapestOption = (room, row) => {
  const o = book(room, row)?.options || {};
  return optionsOf(row).reduce((a, k) => ((o[k] ?? Infinity) < (o[a] ?? Infinity) ? k : a));
};
const meta = (row) => row[5] || {};
const isMeasured = (row) => row[3] === 'measured' || Boolean(meta(row).measure);
const gradeLabel = (g) => (g === 'Standard' ? 'Basic' : g);
const hasGrade = (row) => ['grade', 'floor'].includes(row[3]) || (isMeasured(row) && Boolean(meta(row).grade));
const condOptions = (row) => (meta(row).decking ? [...CONDITIONS, DECKING] : CONDITIONS);
const condLabel = (row, i) => condOptions(row)[i] || CONDITIONS[0];
const hasCond = (row) => row[3] === 'floor' || (isMeasured(row) && Boolean(meta(row).condition));
const FT_PER_M = 3.28084;

const r1 = (n) => Math.round(n * 10) / 10;
const r2 = (n) => Math.round(n * 100) / 100;
// Footprint and run length of built-in carpentry for a floor size.
function runOf(sqm, sz) {
  const area = sqm * sz.share;
  const m = area / sz.depthM;
  return { area, m, ft: m * FT_PER_M };
}
function sizingFor(room) {
  const m = roomItems(room).map((r) => meta(r).measure);
  if (m.includes('cabinetRun')) return SIZING.kitchen;
  if (m.includes('wardrobeRun')) return SIZING.wardrobe;
  return null;
}
// One line that shows the estimate, step by step.
function workingText(room) {
  const sqm = Number(room.sqm);
  const sz = sizingFor(room);
  if (!sz) return `Flooring covers the whole floor: ${sqm} sqm, about ${r1(sqm * SQFT_PER_SQM)} sq ft.`;
  const run = runOf(sqm, sz);
  return `${cap(sz.label)} take up ${Math.round(sz.share * 100)}% of the floor: ${Math.round(sz.share * 100)}% × ${sqm} sqm = ${r2(run.area)} sqm. `
    + `At a standard ${sz.depthM * 1000} mm depth, that is ${r2(run.area)} ÷ ${sz.depthM} = ${r1(run.m)} m, about ${r1(run.ft)} ft run.`;
}
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
// Quantity for a measured item, from the room's floor size. Null if the size is unknown.
// Balcony railing length in metres: the client's figure, or an estimate from the floor size.
function railingM(room) {
  if (Number(room.railM) > 0) return Number(room.railM);
  const sqm = Number(room.sqm);
  if (!sqm) return null;
  const d = SIZING.balcony.depthM;
  return sqm / d + 2 * d;
}
const openingH = (room) => (Number(room.openH) > 0 ? Number(room.openH) : SIZING.balcony.openingHeightM);
const bathWallsSqm = (sqm) => 4 * Math.sqrt(sqm) * SIZING.bathroom.wallHeightM;
function quantity(room, row) {
  if (!isMeasured(row)) return null;
  const m = meta(row).measure;
  if (m === 'railing' || m === 'blindArea') {
    const rail = railingM(room);
    if (!rail) return null;
    return Math.round((m === 'railing' ? rail * FT_PER_M : rail * openingH(room) * SQFT_PER_SQM) * 10) / 10;
  }
  const sqm = Number(room.sqm);
  if (!sqm) return null;
  const k = runOf(sqm, SIZING.kitchen);
  const q = {
    cabinetRun: k.ft,
    backsplash: k.m * SIZING.kitchen.backsplashHeightM * SQFT_PER_SQM,
    wardrobeRun: runOf(sqm, SIZING.wardrobe).ft,
    floor: sqm * SQFT_PER_SQM,
    bathTiles: (sqm + bathWallsSqm(sqm)) * SQFT_PER_SQM,
  }[m];
  return Math.round(q * 10) / 10;
}
const qtyText = (room, row) => (quantity(room, row) == null ? '' : `about ${quantity(room, row)} ${meta(row).unit}`);
const needsSize = (room) => roomItems(room).some((row) => isMeasured(row) && item(room, row).on && quantity(room, row) == null);
/* ---------- Prices ----------
  Prices are not in this file or in rates.js. They live in the Supabase database, which
  visitors cannot read. The server function "price" returns prices for the items a client
  is looking at; we keep the answer in priceBook and draw from it. */
const PRICE_URL = `${SUPABASE_URL}/functions/v1/price`;
let priceBook = {};
let pricesFailed = false;
let priceReqKey = '';
let priceTimer = null;
const serverKey = (room, row) => `${room.id}|${catOf(room)}|${row[0]}`;
const book = (room, row) => priceBook[serverKey(room, row)];

function priceRequest() {
  const items = {};
  withHome().forEach((room) => roomItems(room).forEach((row) => {
    const x = item(room, row);
    items[serverKey(room, row)] = { on: x.on, grade: x.grade, condition: x.condition, option: x.option, qty: isMeasured(row) ? quantity(room, row) : null };
  }));
  return { property: state.property, items };
}
// Ask the server for prices whenever what the client has chosen changes.
function refreshPrices() {
  // A locked plan keeps the prices it was submitted at, even if the rate card changes later.
  if (isLocked() && state.lockedPrices) {
    // Draw again once, now that the saved prices are in place (render() calls this after drawing).
    if (priceBook !== state.lockedPrices) { priceBook = state.lockedPrices; pricesFailed = false; priceReqKey = ''; setTimeout(render, 0); }
    return;
  }
  const req = priceRequest();
  if (!Object.keys(req.items).length) return;
  const key = JSON.stringify(req);
  if (key === priceReqKey) return;
  priceReqKey = key;
  clearTimeout(priceTimer);
  priceTimer = setTimeout(async () => {
    try {
      const res = await fetch(PRICE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_PUBLISHABLE_KEY },
        body: key,
      });
      const data = await res.json();
      if (!res.ok || !data.prices) throw new Error(data.error || 'failed');
      if (key !== priceReqKey) return; // a newer request is on its way
      priceBook = data.prices;
      pricesFailed = false;
    } catch {
      pricesFailed = true;
      priceReqKey = ''; // try again on the next change
    }
    render();
  }, 120);
}

function fromPrice(room, row) {
  const b = book(room, row);
  return b ? b.from : null;
}
function item(room, row) {
  let x = state.items[itemKey(room, row)] || { on: Boolean(meta(row).defaultOn), grade: 'Standard', condition: defaultCondition(row) };
  if (hasCond(row) && !condChoices(row).includes(x.condition)) x = { ...x, condition: defaultCondition(row) };
  if (isChoice(row) && !optionsOf(row).includes(x.option)) return { ...x, option: optionsOf(row)[0] };
  return x;
}
function setItem(roomId, itemId, key, val) {
  const room = findRoom(roomId);
  const row = roomItems(room).find((x) => x[0] === itemId);
  state.items[itemKey(room, row)] = { ...item(room, row), [key]: val };
}
function price(room, row, override = {}) {
  const x = { ...item(room, row), ...override };
  if (!x.on) return 0;
  if (isMeasured(row) && quantity(room, row) == null) return 0;
  const b = book(room, row);
  if (!b) return null;
  if (b.pending) return 0; // priced at the site visit, left out of the total
  if (override.option) return b.options ? b.options[override.option] ?? null : null;
  if (override.grade === 'Standard') return b.standard;
  return b.price;
}
// Totals are null (shown as "S$...") until every price has arrived.
// Items without a rate yet are priced at the site visit.
const isPending = (room, row) => Boolean(item(room, row).on && book(room, row)?.pending);
const priceText = (room, row) => (isPending(room, row) ? 'At site visit' : money(price(room, row)));
const roomMoney = (room) => (roomTotal(room) === 0 && selectedItems(room).some((row) => isPending(room, row)) ? 'At site visit' : money(roomTotal(room)));
const anyPending = () => withHome().some((r) => selectedItems(r).some((row) => isPending(r, row)));
const PENDING_NOTE = 'Items marked "At site visit" are priced when we measure on site and are not in this total.';
const sumOrNull = (list) => (list.some((n) => n == null) ? null : list.reduce((a, n) => a + n, 0));
const roomTotal = (room) => sumOrNull(roomItems(room).map((row) => price(room, row)));
const grandTotal = () => sumOrNull(withHome().map((r) => roomTotal(r)));
const selectedItems = (room) => roomItems(room).filter((row) => item(room, row).on);
const anyItems = () => chosenRooms().some((r) => selectedItems(r).length);
const roomsLeft = () => chosenRooms().filter((r) => !selectedItems(r).length || needsSize(r));
const scopeComplete = () => chosenRooms().length > 0 && roomsLeft().length === 0;

function detailLines(room, row) {
  const x = item(room, row);
  const lines = [...row[4]];
  if (isChoice(row) && meta(row).optionScope) lines.splice(1, 0, ...(meta(row).optionScope[x.option] || []));
  if (['cab', 'counter', 'wardrobe', 'vanity', 'backsplash'].includes(row[0])) {
    lines.splice(1, 0, 'Dismantle or hack and remove existing installations where required and permitted; dispose of debris');
  }
  if (hasCond(row)) {
    const c = condOptions(row)[x.condition] ? x.condition : 0;
    lines.splice(1, 0, ...WORKS_SCOPE[c], ...(meta(row).wet ? WET_SCOPE[c] : []));
  }
  if (isMeasured(row) && quantity(room, row) != null) {
    const m = meta(row).measure;
    const basis = m === 'floor' ? `the whole ${room.sqm} sqm floor`
      : m === 'bathTiles' ? `the ${room.sqm} sqm floor plus full-height walls (about ${r1(bathWallsSqm(Number(room.sqm)))} sqm)`
      : m === 'railing' ? `${r1(railingM(room))} m of railing`
      : m === 'blindArea' ? `${r1(railingM(room))} m of railing × ${openingH(room)} m high`
      : `${sizingFor(room).label} covering ${Math.round(sizingFor(room).share * 100)}% of the ${room.sqm} sqm floor at ${sizingFor(room).depthM * 1000} mm deep`;
    lines.unshift(`Quantity: ${qtyText(room, row)}, based on ${basis}`);
  }
  return lines.filter(Boolean);
}
const detailList = (room, row) => `<ul class="subscopes">${detailLines(room, row).map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`;
const itemLabel = (room, row) => {
  const x = item(room, row);
  const bits = [];
  if (isMeasured(row) && quantity(room, row) != null) bits.push(qtyText(room, row));
  if (isChoice(row)) bits.push(x.option);
  else if (hasGrade(row)) bits.push(gradeLabel(x.grade));
  if (hasCond(row)) bits.push(condLabel(row, x.condition).toLowerCase());
  return esc(row[1]) + (bits.length ? ` <span class="muted">(${esc(bits.join(', '))})</span>` : '');
};

function exclusions() {
  const ex = [...BASE_EXCLUSIONS];
  const has = (id) => withHome().some((r) => roomItems(r).some((row) => row[0] === id && item(r, row).on));
  if (has('sink')) ex.push('Purchase of kitchen sink and tap');
  if (has('wc')) ex.push('Purchase of WC, basin, ready-made vanity set and taps');
  if (has('shower')) ex.push('Purchase of shower fittings');
  if (has('vanity')) ex.push('Purchase of basin and tap for custom vanity');
  return ex;
}
const authority = () => (state.property === 'Condo' ? 'your condo management (MCST)' : 'HDB');

/* Shared step navigation */
function stepNav({ canContinue = true, note = '' } = {}) {
  const last = state.step === STEPS.length - 1;
  return `
  <div class="planner-actions">
    ${state.step > 0 && !isLocked() ? '<button type="button" class="btn btn-ghost" data-action="back">&larr; Back</button>' : ''}
    <p class="nav-note">${note}</p>
    ${last ? '' : `<button type="button" class="btn" data-action="next" ${canContinue ? '' : 'disabled'}>Continue<span class="nav-to"> to ${STEPS[state.step + 1][0].toLowerCase()}</span> &rarr;</button>`}
  </div>`;
}

/* Step 2: Rooms */
function roomCard(r) {
  const cat = catOf(r);
  const meta = [r.type !== r.name ? r.type : '', r.sqm ? `${r.sqm} sqm` : ''].filter(Boolean).join(' · ');
  return `
  <div class="room-card ${r.on ? 'selected' : ''}">
    <button type="button" class="room-card-btn" data-action="reno-toggle" data-id="${r.id}" aria-pressed="${r.on}">
      <span class="check" aria-hidden="true">${r.on ? '&#10003;' : ''}</span>
      <strong>${esc(r.name)}</strong>
      ${meta ? `<small>${esc(meta)}</small>` : ''}
      <small class="${cat ? 'opt' : 'site'}">${cat ? `${CATALOGUE[cat].length} work options` : 'Priced after site visit'}</small>
    </button>
    <button type="button" class="room-remove" data-action="reno-remove" data-id="${r.id}" aria-label="Remove ${esc(r.name)}">&times;</button>
  </div>`;
}
function roomsStep() {
  syncRenoRooms();
  const n = chosenRooms().length;
  return `
  <section class="panel">
    <h2>Which rooms are we renovating?</h2>
    <p class="panel-hint">${state.rooms.length ? 'These are the spaces from your floor plan.' : 'This is a typical layout for your home. Add or remove rooms so it matches yours.'} Tap a room to include it.</p>
    <div class="room-cards">${state.reno.map(roomCard).join('')}</div>
    <div class="add-room-row">
      <select class="input" id="new-room-type" aria-label="Room type to add">${ROOM_TYPES.map((t) => `<option>${t}</option>`).join('')}</select>
      <button type="button" class="btn btn-small btn-outline" data-action="reno-add">+ Add room</button>
    </div>
  </section>
  ${stepNav({ canContinue: n > 0, note: n ? '' : 'Choose at least one room we can price online.' })}`;
}

/* Step 3: Scope of works */
const money2 = (n) => (n == null ? 'S$...' : 'S$' + Number(n).toLocaleString('en-SG', { maximumFractionDigits: 2 }));
// The line under a sized item: quantity, rates and how they combine.
function rateNote(room, row) {
  const b = book(room, row);
  const x = item(room, row);
  const q = qtyText(room, row).replace(/^a/, 'A');
  if (!b) return `${q}.`;
  if (b.pending) return `${q}. Priced at our site visit.`;
  if (b.parts) {
    const p = b.parts;
    return `${q}. Material ${money2(p.material)} per sq ft on ${p.materialQty} sq ft (includes ${Math.round(p.wastage * 100)}% for off-cuts and breakage), labour ${money2(p.labour)} per sq ft${p.hack ? `, hacking, disposal and new screed ${money2(p.hack)} per sq ft on ${p.area} sq ft` : ''}.`;
  }
  if (hasCond(row) && x.condition === 3 && meta(row).decking) return `${q} at ${money2(b.unit)} per sq ft for decking.`;
  return `${q} at ${money2(b.unit)} per ${meta(row).unit}${hasGrade(row) ? ', Basic rate' : ''}${hasCond(row) ? ', before the works scope adjustment' : ''}.`;
}
const measures = (room) => roomItems(room).map((r) => meta(r).measure);
function railingBox(room) {
  const sqm = Number(room.sqm);
  const d = SIZING.balcony.depthM;
  const est = sqm ? sqm / d + 2 * d : null;
  const H = SIZING.balcony.openingHeightM;
  return `
    <div class="size-pair">
      <div>
        <label for="rail-len">Railing length</label>
        <div class="unit-size">
          <input type="text" inputmode="decimal" id="rail-len" class="input" data-rail-room="${room.id}" value="${room.railM ?? ''}" placeholder="${est ? `about ${r1(est)}` : 'e.g. 4'}">
          <span class="unit-convert">m${railingM(room) ? ` · about ${r1(railingM(room) * FT_PER_M)} ft` : ''}</span>
        </div>
      </div>
      <div>
        <label for="open-h">Opening height</label>
        <div class="unit-size">
          <input type="text" inputmode="decimal" id="open-h" class="input" data-openh-room="${room.id}" value="${room.openH ?? ''}" placeholder="${H}">
          <span class="unit-convert">m</span>
        </div>
      </div>
    </div>
    <p class="size-hint">Invisible grilles are priced per foot along the railing, and zip blinds per sq ft of the opening (railing length × height). ${Number(room.railM) > 0
      ? 'We use your railing length.'
      : est ? `No railing length yet, so we estimate it from the floor size: a ${d} m deep balcony with railing on the long side and both ends, ${sqm} ÷ ${d} + 2 × ${d} = ${r1(est)} m.`
        : 'Enter the railing length, or the floor size above and we will estimate it.'} ${Number(room.openH) > 0 ? '' : `Opening height is taken as ${H} m unless you change it.`} We confirm both on site.</p>`;
}

function sizeBox(room) {
  const sqm = Number(room.sqm);
  const kitchen = sizingFor(room) === SIZING.kitchen;
  const bath = measures(room).includes('bathTiles');
  const balcony = measures(room).includes('railing') || measures(room).includes('blindArea');
  return `
  <div class="size-box">
    <label for="room-size">${esc(room.name)} floor size</label>
    <div class="unit-size">
      <input type="text" inputmode="decimal" id="room-size" class="input" data-size-room="${room.id}" value="${room.sqm ?? ''}" placeholder="e.g. 8">
      <span class="unit-convert">sqm${sqm ? ` · about ${Math.round(sqm * SQFT_PER_SQM)} sq ft` : ''}</span>
    </div>
    <p class="size-hint">${sqm && bath
      ? `<strong>How we estimate:</strong> tiling covers the ${sqm} sqm floor and full-height walls. Walls are estimated as 4 × √${sqm} × ${SIZING.bathroom.wallHeightM} m = ${r1(bathWallsSqm(sqm))} sqm, so about ${r1((sqm + bathWallsSqm(sqm)) * SQFT_PER_SQM)} sq ft in all. Our designer confirms the measurements on site.`
      : sqm
      ? `<strong>How we estimate:</strong> ${workingText(room)}${kitchen
        ? ` The countertop runs the same length, the backsplash is that length × ${SIZING.kitchen.backsplashHeightM * 1000} mm high, and flooring covers the whole ${sqm} sqm.`
        : ''} ${sizingFor(room) ? 'Our designer confirms the exact layout on site.' : 'Our designer confirms the measurements on site.'}`
      : `We price ${kitchen ? 'your kitchen' : sizingFor(room) ? 'built-in wardrobes' : bath ? 'the tiling' : 'the flooring'} from this room's floor size. You will find it on your floor plan, or multiply the length by the width in metres.`}</p>
    ${balcony ? railingBox(room) : ''}
  </div>`;
}

function scopeStep() {
  const rooms = withHome();
  if (!rooms.length) return `<section class="panel"><h2>No rooms chosen yet</h2><p class="panel-hint">Go back and choose at least one room.</p></section>${stepNav({ canContinue: false })}`;
  if (!rooms.some((r) => r.id === state.activeRoom)) state.activeRoom = rooms[0].id;
  const room = rooms.find((r) => r.id === state.activeRoom);
  const idx = rooms.indexOf(room);
  return `
  <section class="panel">
    <div class="room-tabs" role="tablist">
      ${rooms.map((r) => {
        const done = isHome(r) ? selectedItems(r).length > 0 : !roomsLeft().some((x) => x.id === r.id);
        return `<button type="button" role="tab" aria-selected="${r.id === room.id}" class="pill ${r.id === room.id ? 'active' : ''} ${done ? 'done' : ''}" data-action="tab" data-id="${r.id}">${done ? '<b aria-hidden="true">&#10003;</b>' : ''}${esc(r.name)}<span>${done ? roomMoney(r) : 'To do'}</span></button>`;
      }).join('')}
    </div>
    <h2>${esc(room.name)}</h2>
    <p class="panel-hint">Tick the works you want. Prices update as you go.</p>
    ${roomItems(room).some(isMeasured) ? sizeBox(room) : ''}
    ${roomItems(room).map((row) => {
      const x = item(room, row);
      return `
      <div class="scope ${x.on ? 'on' : ''}">
        <label class="scope-head">
          <input type="checkbox" data-item="${row[0]}" data-room="${room.id}" ${x.on ? 'checked' : ''}>
          <strong>${esc(row[1])}</strong>
          <span class="scope-price">${(() => {
            if (isMeasured(row) && quantity(room, row) == null) return 'Add size above';
            if (x.on) return priceText(room, row);
            return fromPrice(room, row) == null && book(room, row)?.pending ? 'At site visit' : `from ${money(fromPrice(room, row))}`;
          })()}</span>
        </label>
        ${isMeasured(row) && quantity(room, row) != null ? `<p class="scope-note">${rateNote(room, row)}</p>` : ''}
        ${meta(row).note ? `<p class="scope-note">${esc(meta(row).note)}</p>` : ''}
        ${x.on && hasCond(row) && meta(row).wet ? `<p class="scope-note">${esc(WET_NOTES[condOptions(row)[x.condition] ? x.condition : 0])}</p>` : ''}
        ${x.on && isChoice(row) && meta(row).optionNotes?.[x.option] ? `<p class="scope-note">${esc(meta(row).optionNotes[x.option])}</p>` : ''}
        ${x.on ? `
        <div class="scope-controls">
          ${isChoice(row) ? `<label>Option<select class="input" data-room="${room.id}" data-item="${row[0]}" data-key="option">${optionsOf(row).map((o) => `<option value="${esc(o)}" ${x.option === o ? 'selected' : ''}>${esc(o)} (${book(room, row)?.options?.[o] == null && book(room, row) ? 'at site visit' : money(book(room, row)?.options?.[o])})</option>`).join('')}</select></label>` : ''}
          ${hasGrade(row) ? `<label>Quality level<select class="input" data-room="${room.id}" data-item="${row[0]}" data-key="grade">${['Standard', 'Premium'].map((g) => `<option value="${g}" ${x.grade === g ? 'selected' : ''}>${gradeLabel(g)}</option>`).join('')}</select></label>` : ''}
          ${hasCond(row) ? `<label>Works scope<select class="input" data-room="${room.id}" data-item="${row[0]}" data-key="condition">${condChoices(row).map((i) => `<option value="${i}" ${x.condition === i ? 'selected' : ''}>${esc(condOptions(row)[i])}</option>`).join('')}</select></label>` : ''}
        </div>
        <details><summary>What is included</summary>${detailList(room, row)}</details>` : ''}
      </div>`;
    }).join('')}
    <div class="room-total-line"><span>${esc(room.name)} total</span><strong>${roomMoney(room)}</strong></div>
    ${(() => {
      const left = roomsLeft().filter((r) => r.id !== room.id);
      const nxt = left.find((r) => rooms.indexOf(r) > idx) || left[0];
      return nxt && selectedItems(room).length ? `<button type="button" class="link-btn next-room" data-action="tab" data-id="${nxt.id}">Next room to do: ${esc(nxt.name)} &rarr;</button>` : '';
    })()}
    ${ROOM_NOTES[catOf(room)] ? `<p class="notice">${esc(ROOM_NOTES[catOf(room)][state.property] || '')}</p>` : ''}
    <p class="notice">Works are subject to ${authority()} rules and checks on site. Electrical works, plumbing changes and other excluded items are assessed separately.</p>
  </section>
  ${stepNav({
    canContinue: scopeComplete(),
    note: scopeComplete() ? 'All rooms done.' : `Choose at least one work item in every room to continue. Still to do: ${roomsLeft().map((r) => esc(r.name) + (needsSize(r) && selectedItems(r).length ? ' (add its size)' : '')).join(', ')}.`,
  })}`;
}

/* Step 4: Design & materials */
function designStep() {
  const rooms = chosenRooms();
  return `
  <section class="panel">
    <h2>Choose a theme for each room</h2>
    <p class="panel-hint">Not sure? Choose "Not sure yet" and our designer will go through options with you.</p>
    <div class="apply-all">
      <span>Same theme everywhere?</span>
      <select class="input" id="theme-all" aria-label="Theme for all rooms">${THEMES.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select>
      <button type="button" class="btn btn-small btn-outline" data-action="theme-all">Apply to all rooms</button>
    </div>
    <div class="theme-rows">
      ${rooms.map((r) => {
        const t = themeOf(state.styles[r.id]);
        return `
        <div class="theme-row">
          ${swatch(t)}
          <div class="theme-room">
            <strong>${esc(r.name)}</strong>
            <small>${esc(t.desc)}</small>
          </div>
          <select class="input" data-theme-room="${r.id}" aria-label="Theme for ${esc(r.name)}">
            ${THEMES.map((x) => `<option value="${x.id}" ${x.id === t.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}
          </select>
        </div>`;
      }).join('')}
    </div>
  </section>
  <section class="panel">
    <h2>The themes at a glance</h2>
    <div class="theme-gallery">
      ${THEMES.filter((t) => t.id !== 'unsure').map((t) => `
        <div class="theme-card">
          ${t.image
            ? `<button type="button" class="theme-photo" data-open-image="${esc(t.image)}" aria-label="Enlarge ${esc(t.name)} photo">${swatch(t)}</button>`
            : swatch(t)}
          <strong>${esc(t.name)}</strong><small>${esc(t.desc)}</small>
          ${t.credit ? `<small class="credit">${esc(t.credit)}</small>` : ''}
        </div>`).join('')}
    </div>
  </section>
  ${stepNav()}`;
}

/* Step 5: Budget allocation */
function budgetStep() {
  const rooms = withHome();
  const total = grandTotal();
  const b = Number(state.budget) || 0;
  const scale = Math.max(total, b) || 1;
  const diff = b - total;
  const savings = [];
  if (b && total > b) {
    rooms.forEach((r) => selectedItems(r).forEach((row) => {
      if (isChoice(row)) {
        const cheap = cheapestOption(r, row);
        const save = price(r, row) - price(r, row, { option: cheap });
        if (save > 0 && Number.isFinite(save)) savings.push({ r, row, save, key: 'option', value: cheap, label: `Switch to ${cheap}` });
      } else if (hasGrade(row) && item(r, row).grade === 'Premium') {
        const save = price(r, row) - price(r, row, { grade: 'Standard' });
        if (Number.isFinite(save) && save > 0) savings.push({ r, row, save, key: 'grade', value: 'Standard', label: 'Switch to Basic' });
      }
    }));
    savings.sort((a, c) => c.save - a.save);
  }
  const site = siteVisitRooms();
  return `
  <section class="panel">
    <div class="budget-head">
      <div><p class="eyebrow">Your estimate</p><p class="big-total">${money(total)}</p></div>
      <div class="budget-input">
        <label for="budget">Your budget</label>
        <div class="money-input"><span>S$</span><input type="text" inputmode="numeric" id="budget" placeholder="Add a budget" value="${b ? b.toLocaleString('en-SG') : ''}"></div>
      </div>
    </div>
    ${b ? `
    <div class="budget-bar" aria-hidden="true">
      <div class="budget-fill ${total > b ? 'over' : ''}" style="width:${Math.min(100, (total / scale) * 100)}%"></div>
      <div class="budget-mark" style="left:${(b / scale) * 100}%"></div>
    </div>
    <p class="budget-status ${total > b ? 'over' : 'under'}">${total > b
      ? `${money(-diff)} over your budget of ${money(b)}.`
      : `${money(diff)} left within your budget of ${money(b)}. We recommend keeping some of it aside for surprises found on site.`}</p>`
    : '<p class="panel-hint">Add a budget above to see how your plan compares.</p>'}
  </section>

  <section class="panel">
    <h2>How it splits across your rooms</h2>
    <div class="alloc">
      ${rooms.map((r) => {
        const t = roomTotal(r);
        return `
        <div class="alloc-row">
          <div class="alloc-label"><strong>${esc(r.name)}</strong><span>${money(t)}${total ? ` · ${Math.round((t / total) * 100)}%` : ''}</span></div>
          <div class="alloc-bar"><div style="width:${(t / scale) * 100}%"></div></div>
          ${selectedItems(r).length ? `<details><summary>${selectedItems(r).length} item${selectedItems(r).length > 1 ? 's' : ''}</summary>
            <ul class="alloc-items">${selectedItems(r).map((row) => `<li><span>${itemLabel(r, row)}</span><span>${priceText(r, row)}</span></li>`).join('')}</ul></details>` : '<small class="muted">No works chosen</small>'}
        </div>`;
      }).join('')}
    </div>
    ${site.length ? `<p class="notice">Also on your list, priced after our site visit: ${site.map((r) => esc(r.name)).join(', ')}.</p>` : ''}
  </section>

  ${savings.length ? `
  <section class="panel">
    <h2>Ways to bring it back within budget</h2>
    <p class="panel-hint">These switches save the most. You can always change your mind.</p>
    <ul class="savings">
      ${savings.slice(0, 5).map((s) => `<li><span>${esc(s.r.name)}: ${esc(s.row[1])}</span><span class="save">Save ${money(s.save)}</span><button type="button" class="btn btn-small btn-outline" data-action="downgrade" data-room="${s.r.id}" data-item="${s.row[0]}" data-key="${s.key}" data-value="${esc(s.value)}">${esc(s.label)}</button></li>`).join('')}
    </ul>
  </section>` : ''}

  <section class="panel">
    <details><summary>Not included in this estimate</summary><ul class="subscopes">${exclusions().map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>
  </section>
  ${stepNav({ canContinue: anyItems() })}`;
}

/* Step 6: Your quote */
function makeRef() {
  const d = new Date();
  const ymd = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const rand = Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('');
  return `FS-${ymd}-${rand}`;
}
const today = () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const homeLabel = () => {
  const p = PROPERTY[state.property];
  const s = p && p.subtypes.find((x) => x.id === state.subtype);
  return p ? `${p.label}${s ? ', ' + s.label : ''}` : '';
};
const contactSet = (v) => v && !/^\[.*\]$/.test(v);

let quoteOpen = false; // the full quote breakdown starts folded; remember if the client opens it
function quoteStep() {
  if (!state.quoteRef) { state.quoteRef = makeRef(); save(); }
  const rooms = withHome().filter((r) => selectedItems(r).length);
  const b = Number(state.budget) || 0;
  const total = grandTotal();
  const site = siteVisitRooms();
  const sent = isLocked() || state.submitted === submitKey();
  return `
  <article class="quote" id="quote">
    <header class="quote-head">
      <div><span class="logo">Frank<span>Space</span></span><p class="quote-tag">Just being Frank, from start to finish.</p></div>
      <div class="quote-meta"><strong>Preliminary quote</strong><span>Ref ${esc(state.quoteRef)}</span><span>${today()}</span></div>
    </header>
    <dl class="quote-facts">
      <div><dt>Home</dt><dd>${esc(homeLabel())}</dd></div>
      ${unitSqm() ? `<div><dt>Unit size</dt><dd>${unitSqm()} sqm (${Math.round(unitSqm() * SQFT_PER_SQM).toLocaleString('en-SG')} sq ft)</dd></div>` : ''}
      <div><dt>Current finishes</dt><dd>${esc(FINISHES[state.finish]?.label || '')}</dd></div>
      ${b ? `<div><dt>Your budget</dt><dd>${money(b)}</dd></div>` : ''}
    </dl>
    <div class="quote-total"><span>Total estimate</span><strong>${money(total)}</strong></div>
    ${b ? `<p class="muted quote-budget">${total > b ? `${money(total - b)} over your budget.` : `${money(b - total)} within your budget.`}</p>` : ''}
    ${anyPending() ? `<p class="quote-excl">${PENDING_NOTE}</p>` : ''}
    <p class="quote-excl">Excludes permit and approval charges (${authority()} or other authorities).</p>
    <details class="quote-more" id="quote-more" ${quoteOpen ? 'open' : ''}>
      <summary><span class="quote-more-show">See the full breakdown</span><span class="quote-more-hide">Hide the breakdown</span> <small>${rooms.length} ${rooms.length === 1 ? 'area' : 'areas'}, ${rooms.reduce((n, r) => n + selectedItems(r).length, 0)} items</small></summary>
    ${rooms.map((r) => `
      <section class="quote-room">
        <div class="quote-room-head"><h3>${esc(r.name)}</h3><strong>${roomMoney(r)}</strong></div>
        ${isHome(r) ? '' : `<p class="muted">Theme: ${esc(themeOf(state.styles[r.id]).name)}${r.sqm ? ` · ${r.sqm} sqm` : ''}</p>`}
        ${selectedItems(r).map((row) => `
          <div class="quote-item">
            <div class="quote-line"><span>${itemLabel(r, row)}</span><span>${priceText(r, row)}</span></div>
            ${detailList(r, row)}
          </div>`).join('')}
      </section>`).join('')}
    ${site.length ? `<p class="notice">Priced after our site visit: ${site.map((r) => esc(r.name)).join(', ')}.</p>` : ''}
    ${state.planThumb ? `<section class="quote-plan"><h3>Floor plan reference</h3><img src="${state.planThumb}" alt="Floor plan"></section>` : ''}
    <h3>Not included</h3>
    <ul class="subscopes">${exclusions().map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
    <p class="quote-small">This is a preliminary estimate, not a binding quotation. Final prices depend on a site visit, measurements, agreed specifications and ${authority()} requirements. Nothing will be added to your final bill without your written approval.</p>
    ${contactSet(CONTACT.phone) || contactSet(CONTACT.email) ? `<p class="quote-small">Frank Space${contactSet(CONTACT.phone) ? ' · ' + esc(CONTACT.phone) : ''}${contactSet(CONTACT.email) ? ' · ' + esc(CONTACT.email) : ''}</p>` : ''}
    </details>
  </article>

  <section class="panel no-print">
    <h2>What happens next</h2>
    <p class="panel-hint">Submit your quote to Frank Space and we will look at what we can take off it. We will call you to go through it, answer questions and arrange a site visit. Quote reference <strong>${esc(state.quoteRef)}</strong>.</p>
    ${isLocked() ? `<p class="status ok lock-note">Your plan was submitted on ${esc(fmtLockDate())} and is now locked, so it stays the basis for our discussion with you. If you want to change anything, tell your consultant and we will reopen it for you.</p>` : ''}
    <div class="quote-actions">
      <button type="button" class="btn" data-action="submit-quote" ${sent ? 'disabled' : ''}>${sent ? 'Submitted to Frank Space' : 'Submit to Frank Space for discount'}</button>
      ${contactSet(CONTACT.phone) ? `<a class="btn btn-outline" href="tel:${esc(CONTACT.phone.replace(/\s/g, ''))}">Call ${esc(CONTACT.phone)}</a>` : ''}
    </div>
    <p class="status info" id="submit-status" role="status" ${state.submitted === submitKey() && !isLocked() ? '' : 'hidden'}>${state.submitted === submitKey() ? 'Thank you. Your quote is with our team and our consultant will get back to you for a friendly meetup.' : ''}</p>
    <p class="muted next-stage-note">Once you sign your quote with us, the next stage, Permits &amp; preparation, opens in the tabs at the top of this page.</p>
    ${isLocked() ? '' : '<p class="status info" id="quote-saved" role="status">Saving to your account...</p>'}
  </section>
  ${stepNav()}`;
}

function quoteText() {
  const L = [`Frank Space preliminary quote ${state.quoteRef} (${today()})`, `Home: ${homeLabel()}`];
  if (unitSqm()) L.push(`Unit size: ${unitSqm()} sqm`);
  if (Number(state.budget)) L.push(`My budget: ${money(state.budget)}`);
  withHome().filter((r) => selectedItems(r).length).forEach((r) => {
    L.push('', `${r.name}${isHome(r) ? '' : ` (${themeOf(state.styles[r.id]).name})`}: ${roomMoney(r)}`);
    selectedItems(r).forEach((row) => {
      const x = item(r, row);
      const detail = (isMeasured(row) ? ', ' + qtyText(r, row) : '') + (isChoice(row) ? ', ' + x.option : `${hasGrade(row) ? ', ' + gradeLabel(x.grade) : ''}${hasCond(row) ? ', ' + condLabel(row, x.condition).toLowerCase() : ''}`);
      L.push(`- ${row[1]}${detail}: ${priceText(r, row)}`);
    });
  });
  const site = siteVisitRooms();
  if (site.length) L.push('', `Priced after site visit: ${site.map((r) => r.name).join(', ')}`);
  L.push('', `Total estimate: ${money(grandTotal())}`, ...(anyPending() ? [PENDING_NOTE] : []), `Excludes permit and approval charges (${authority()} or other authorities).`);
  return L.join('\n');
}

// The same quote as data, so Frank Space can start a confirmed quote from it.
function quoteData() {
  const lines = [];
  withHome().filter((r) => selectedItems(r).length).forEach((r) => {
    selectedItems(r).forEach((row) => {
      const x = item(r, row);
      const detail = (isMeasured(row) ? ', ' + qtyText(r, row) : '') + (isChoice(row) ? ', ' + x.option : `${hasGrade(row) ? ', ' + gradeLabel(x.grade) : ''}${hasCond(row) ? ', ' + condLabel(row, x.condition).toLowerCase() : ''}`);
      lines.push({ area: r.name, item: row[1] + detail, scope: detailLines(r, row), amount: isPending(r, row) ? null : price(r, row) });
    });
  });
  // Design theme per area, as the client chose it. Two rooms with the same name share an entry.
  const themes = {};
  withHome().filter((r) => !isHome(r) && selectedItems(r).length).forEach((r) => {
    const t = themeOf(state.styles[r.id]).name;
    themes[r.name] = themes[r.name] && themes[r.name] !== t && !themes[r.name].split(' / ').includes(t) ? `${themes[r.name]} / ${t}` : t;
  });
  return { home: homeLabel(), lines, excluded: exclusions(), site: siteVisitRooms().map((r) => r.name), authority: authority(), themes };
}

// What was submitted: the reference plus the total, so a changed quote can be sent again.
const submitKey = () => `${state.quoteRef}|${grandTotal()}`;
const SUBMIT_URL = `${SUPABASE_URL}/functions/v1/submit-quote`;
let html2pdfLoad = null;
function loadHtml2pdf() {
  html2pdfLoad = html2pdfLoad || new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'vendor/html2pdf/html2pdf.bundle.min.js';
    s.onload = () => resolve(window.html2pdf);
    s.onerror = () => { html2pdfLoad = null; reject(new Error('pdf library')); };
    document.head.appendChild(s);
  });
  return html2pdfLoad;
}

async function quotePdfBase64() {
  const html2pdf = await loadHtml2pdf();
  const el = document.getElementById('quote');
  el.querySelectorAll('details').forEach((d) => { d.open = true; });
  el.classList.add('pdf-render');
  try {
    const uri = await html2pdf().set({
      margin: [10, 10, 12, 10],
      image: { type: 'jpeg', quality: 0.85 },
      html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff', scrollX: 0, scrollY: 0 },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
      pagebreak: { mode: ['css', 'legacy'], avoid: ['.quote-head', '.quote-item', '.quote-room-head', '.quote-total', '.quote-plan', 'li'] },
    }).from(el).outputPdf('datauristring');
    return uri.split(',')[1];
  } finally {
    el.classList.remove('pdf-render');
  }
}

async function submitQuote(btn) {
  if (!(await Auth.require('quote'))) return;
  const status = document.getElementById('submit-status');
  const show = (msg, kind) => { status.textContent = msg; status.className = `status ${kind}`; status.hidden = false; };
  if (grandTotal() == null) { show('Prices are still loading. Please try again in a moment.', 'warn'); return; }
  btn.disabled = true;
  btn.textContent = 'Preparing your quote...';
  try {
    const pdf = await quotePdfBase64();
    btn.textContent = 'Sending...';
    const res = await fetch(SUBMIT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${Auth.token}`, apikey: SUPABASE_PUBLISHABLE_KEY },
      body: JSON.stringify({ ref: state.quoteRef, property: homeLabel(), type: state.property, total: grandTotal(), items: priceRequest().items, text: quoteText(), pdf }),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || `status ${res.status}`);
    state.submitted = submitKey();
    state.locked = { ref: state.quoteRef, at: new Date().toISOString() };
    window.dispatchEvent(new Event('quote-submitted')); // the timeline picks up the discussion milestone
    state.lockedPrices = priceBook;
    save();
    saveQuoteSoon(true); // store the plan exactly as submitted, the basis it is now locked to
    render();
    const done = document.getElementById('submit-status');
    const show2 = (msg, kind) => { done.textContent = msg; done.className = `status ${kind}`; done.hidden = false; };
    show2(`Thank you. Your quote is with our team and our consultant will get back to you for a friendly meetup.${out.copySent ? ` A copy is on its way to ${Auth.user.email}.` : ''}`, 'ok');
  } catch (e) {
    btn.disabled = false;
    btn.textContent = 'Submit to Frank Space for discount';
    show(/sign in/i.test(e.message) ? 'Your sign-in has expired. Please sign in again and resubmit.' : /hour/.test(e.message) ? e.message : 'We could not send your quote just now. Please try again in a minute, or call us.', 'warn');
  }
}

/* ---------- Lock after submission ---------- */
// Once a client submits, the planner locks to the plan they sent, so it stays the agreed basis.
// The lock comes from their account, not this browser: their latest submission locks it unless
// Frank Space reopened the planner after it (journeys.planner_reopened_at, set on the admin page).
function isLocked() { return Boolean(state.locked); }
const fmtLockDate = () => new Date(state.locked.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
let lockSyncing = false;
async function syncLock() {
  if (!Auth.user || !Auth.db || lockSyncing) return;
  lockSyncing = true;
  try {
    const [s, j] = await Promise.all([
      Auth.db.from('quote_submissions').select('ref, created_at').eq('user_id', Auth.user.id).order('created_at', { ascending: false }).limit(1),
      Auth.db.from('journeys').select('planner_reopened_at').eq('user_id', Auth.user.id).maybeSingle(),
    ]);
    if (s.error || !Array.isArray(s.data)) return; // could not check: keep things as they are
    const last = s.data[0];
    const reopened = j.data && j.data.planner_reopened_at;
    const locked = Boolean(last) && !(reopened && new Date(reopened) > new Date(last.created_at));
    if (!locked) {
      if (state.locked) { state.locked = null; state.lockedPrices = null; state.submitted = null; priceReqKey = ''; save(); render(); }
      return;
    }
    if (state.locked && state.quoteRef === last.ref) return; // already showing the submitted plan
    const q = await Auth.db.from('quotes').select('plan').eq('user_id', Auth.user.id).eq('ref', last.ref).maybeSingle();
    if (q.data && q.data.plan) state = { ...blank(), ...q.data.plan };
    state.quoteRef = last.ref;
    state.locked = { ref: last.ref, at: last.created_at };
    state.step = QUOTE_STEP;
    state.submitted = submitKey();
    save(); render();
  } finally {
    lockSyncing = false;
  }
}

/* ---------- Page frame ---------- */

function renderSteps() {
  document.getElementById('steps').innerHTML = STEPS.map(([name], i) => {
    const can = canReach(i);
    return `<li class="${i === state.step ? 'current' : i < state.step ? 'done' : ''}">
      <button type="button" data-action="goto" data-step="${i}" ${can ? '' : 'disabled'} ${i === state.step ? 'aria-current="step"' : ''}><span>${i < state.step ? '&#10003;' : i + 1}</span>${name}${i === QUOTE_STEP && !Auth.user ? LOCK : ''}</button></li>`;
  }).join('');
  document.getElementById('step-title').textContent = STEPS[state.step][1];
  document.getElementById('step-lead').textContent = STEPS[state.step][2];
}

function renderPlanRef() {
  const show = Boolean(state.planThumb && state.step >= 1);
  document.getElementById('plan-ref').innerHTML = show ? `
    <div class="plan-ref-card">
      <div class="plan-ref-head"><p class="eyebrow">Your floor plan</p><button type="button" class="link-btn" data-open-plan>Enlarge</button></div>
      <button type="button" class="plan-ref-img" data-open-plan aria-label="Enlarge floor plan"><img src="${state.planThumb}" alt="Your floor plan"></button>
    </div>` : '';
  document.getElementById('plan-float').hidden = !show;
  document.getElementById('plan-dialog-img').src = state.planThumb || '';
}

function renderSummary() {
  const p = state.property ? PROPERTY[state.property] : null;
  const s = p && state.subtype ? p.subtypes.find((x) => x.id === state.subtype) : null;
  const total = grandTotal();
  const b = Number(state.budget) || 0;
  const chosen = state.reno.filter((r) => r.on);
  const rows = [
    ['Home', p ? (s ? `${p.label}, ${s.label}` : p.label) : null],
    ['Current finishes', state.finish ? FINISHES[state.finish].label : null],
    ['Unit size', unitSqm() ? `${unitSqm()} sqm (${Math.round(unitSqm() * SQFT_PER_SQM).toLocaleString('en-SG')} sq ft)` : null],
    ['Floor plan', state.plan ? state.plan.name : null],
    ['Rooms to renovate', state.step > 0 && chosen.length ? chosen.map((r) => r.name).join(', ') : null],
    ['Reference budget', b ? money(b) : null],
  ];
  const estimate = state.step > 0 ? `
    <div class="summary-estimate">
      <dt>Running estimate</dt><dd>${money(total)}</dd>
      ${b && total ? `<p class="${total > b ? 'over' : 'under'}">${total > b ? `${money(total - b)} over budget` : `${money(b - total)} left in budget`}</p>` : ''}
    </div>` : '';
  document.getElementById('summary').innerHTML = estimate + rows.map(([k, v]) =>
    `<div><dt>${k}</dt><dd class="${v ? '' : 'empty'}">${v ? esc(v) : 'Not set yet'}</dd></div>`).join('');
}

const QUOTE_STEP = 5;
const LOCK = '<svg class="locked-icon" viewBox="0 0 24 24" aria-label="Sign in needed"><path d="M6 11h12v10H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';

function renderAuthArea() {
  const u = Auth.user;
  document.getElementById('auth-area').innerHTML = u
    ? `<span class="auth-email" title="${esc(u.email || '')}">${esc((u.user_metadata || {}).full_name || u.email || 'Signed in')}</span><button type="button" class="link-btn" id="sign-out">Sign out</button>`
    : '<button type="button" class="link-btn" id="sign-in">Sign in</button>';
  renderAccountMenu();
}

/* Account menu: name, sign-in or sign-out, Start again and the site links (on phones) */
const PERSON_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
function renderAccountMenu() {
  const u = Auth.user;
  const name = u ? ((u.user_metadata || {}).full_name || u.email || 'Signed in') : '';
  const btn = document.getElementById('account-btn');
  const first = name.trim().split(/[\s@]/)[0];
  btn.innerHTML = u
    ? `<span class="account-avatar">${esc(name.trim().charAt(0).toUpperCase())}</span><span class="account-label">${esc(first)}</span>`
    : `<span class="account-avatar">${PERSON_ICON}</span><span class="account-label">Sign in</span>`;
  btn.classList.toggle('signed-in', !!u);
  document.getElementById('account-panel').innerHTML = `
    ${u ? `<div class="account-who"><strong>${esc(name)}</strong>${u.email && u.email !== name ? `<small>${esc(u.email)}</small>` : ''}</div>`
      : '<div class="account-who"><strong>Not signed in</strong><small>Sign in to see your saved quote and stages.</small></div>'}
    ${u ? '' : '<button type="button" data-menu="sign-in">Sign in</button>'}
    ${isLocked() ? '' : '<button type="button" data-menu="reset">Start again</button>'}
    <span class="menu-site"><a href="index.html#proposition">Our proposition</a><a href="index.html#journey">Your journey</a><a href="index.html#contact">Contact</a></span>
    <a href="index.html">Frank Space home</a>
    ${u ? '<button type="button" data-menu="sign-out">Sign out</button>' : ''}`;
}
function setAccountMenu(open) {
  document.getElementById('account-panel').hidden = !open;
  document.getElementById('account-btn').setAttribute('aria-expanded', String(open));
}

// Save the quote to the client's account so the team can follow up. Debounced.
let saveTimer = null;
function saveQuoteSoon(force = false) {
  if (isLocked() && !force) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    if (!Auth.user || !Auth.db || state.step !== QUOTE_STEP || grandTotal() == null) return;
    const { error } = await Auth.db.from('quotes').upsert({
      user_id: Auth.user.id,
      email: Auth.user.email,
      full_name: (Auth.user.user_metadata || {}).full_name || null,
      phone: (Auth.user.user_metadata || {}).phone || null,
      ref: state.quoteRef,
      property: homeLabel(),
      total: grandTotal(),
      plan: state,
      quote_text: quoteText(),
      quote_data: quoteData(),
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id,ref' });
    const el = document.getElementById('quote-saved');
    if (el) {
      el.textContent = error ? 'We could not save this quote to your account just now. Your plan is still in this browser.' : `Saved to your account (${Auth.user.email}).`;
      el.className = `status ${error ? 'warn' : 'ok'}`;
    }
  }, 800);
}

function render() {
  const s = state.step;
  document.getElementById('app').innerHTML = [
    () => propertyPanel() + finishesPanel() + budgetPanel() + unitSizePanel() + floorPlanPanel()
      + stepNav({ canContinue: step1Ready(), note: step1Ready() ? '' : 'Choose your home type and current finishes to continue.' }),
    roomsStep, scopeStep, designStep, budgetStep, quoteStep,
  ][s]();
  renderSteps();
  const curStep = document.querySelector('#steps li.current');
  if (curStep) { const ol = curStep.parentElement; ol.scrollLeft += curStep.getBoundingClientRect().left - ol.getBoundingClientRect().left; }
  renderSummary();
  renderPlanRef();
  renderAuthArea();
  // Start again lives in the account menu; the hidden button keeps its click handler.
  refreshPrices();
  const warn = document.getElementById('price-warning');
  if (warn) warn.hidden = !pricesFailed;
  if (state.step === QUOTE_STEP && Auth.user) saveQuoteSoon();
}

// Steps open in order: home details first, then rooms, then works in every room.
function canReach(n) {
  if (isLocked()) return n === QUOTE_STEP;
  if (n === 0) return true;
  if (!step1Ready()) return false;
  if (n <= 2) return true;
  return scopeComplete();
}

function goTo(n) {
  if (n < 0 || n >= STEPS.length || !canReach(n)) return;
  // The quote needs a sign-in. Their plan stays as it is while they sign in.
  if (n === QUOTE_STEP && !Auth.user) {
    Auth.require('quote').then((ok) => { if (ok) goTo(n); });
    return;
  }
  if (n >= 1) syncRenoRooms();
  state.step = n;
  save(); render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ---------- Floor plan handling ---------- */

function setStatus(text, kind = 'info') { status = { text, kind }; }

const THUMB_EDGE = 1400;

// Make a compressed JPEG of the plan to show beside every step. PDFs: first page via pdf.js.
async function makeThumb(file) {
  const toJpeg = (source, w, h) => {
    const scale = Math.min(1, THUMB_EDGE / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.round(w * scale); c.height = Math.round(h * scale);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(source, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  };
  if (file.type === 'application/pdf') {
    const pdfjs = await import('./vendor/pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('vendor/pdfjs/pdf.worker.min.mjs', location.href).href;
    const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(3, THUMB_EDGE / Math.max(base.width, base.height)) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, canvas, viewport }).promise;
    await task.destroy();
    return toJpeg(canvas, canvas.width, canvas.height);
  }
  const img = new Image();
  img.src = planPreviewUrl;
  await img.decode();
  return toJpeg(img, img.naturalWidth, img.naturalHeight);
}

async function acceptFile(file) {
  if (!file) return;
  const isPdf = file.type === 'application/pdf';
  const isImage = /^image\/(jpeg|png|webp)$/.test(file.type);
  if (!isPdf && !isImage) { setStatus('Please upload a JPG, PNG or PDF file.', 'warn'); render(); return; }
  if (isPdf && file.size > MAX_PDF_BYTES) {
    setStatus(`That PDF is ${fmtSize(file.size)}. Please use one under 3 MB, or upload a screenshot of the plan instead.`, 'warn');
    render(); return;
  }
  if (planPreviewUrl) URL.revokeObjectURL(planPreviewUrl);
  planFile = file;
  planPreviewUrl = URL.createObjectURL(file);
  state.plan = { name: file.name, type: file.type, size: file.size };
  state.rooms = state.rooms.filter((r) => r.source !== 'ai');
  state.aiNotes = '';
  state.planThumb = null;
  pendingThumb = null;
  setStatus('');
  save(); render();
  try {
    // Kept on this device only until the reader confirms it is a floor plan; only then is it
    // saved with the quote, so a stray or unsuitable picture never reaches the quote or our inbox.
    pendingThumb = await makeThumb(file);
  } catch (err) {
    console.warn('Could not make a preview of the plan', err);
  }
  save(); render();
}

// Scale large images down so the upload stays small and fast.
function imageToBase64(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(img.width, img.height));
      if (scale === 1 && file.size < 2 * 1024 * 1024) {
        const fr = new FileReader();
        fr.onload = () => resolve({ mimeType: file.type, data: fr.result.split(',')[1] });
        fr.onerror = reject;
        fr.readAsDataURL(file);
        return;
      }
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      resolve({ mimeType: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.88).split(',')[1] });
    };
    img.onerror = () => reject(new Error('Could not open that image.'));
    img.src = planPreviewUrl;
  });
}

function pdfToBase64(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve({ mimeType: 'application/pdf', data: fr.result.split(',')[1] });
    fr.onerror = reject;
    fr.readAsDataURL(file);
  });
}

async function readPlan() {
  if (!planFile || reading) return;
  if (!Auth.user) { if (await Auth.require('plan')) readPlan(); return; }
  reading = true;
  setStatus('This usually takes a few seconds.', 'info');
  render();
  try {
    const payload = planFile.type === 'application/pdf' ? await pdfToBase64(planFile) : await imageToBase64(planFile);
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${Auth.token}` },
      body: JSON.stringify({ ...payload, property: state.property, subtype: state.subtype, unitSqm: unitSqm() }),
    });
    if (res.status === 404) throw new Error('not-deployed');
    if (res.status === 401) {
      await Auth.signOut();
      setStatus('Your sign-in has expired. Please sign in again, then press "Read my floor plan".', 'warn');
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 422) {
      planFile = null; pendingThumb = null; state.plan = null; state.planThumb = null;
      if (planPreviewUrl) { URL.revokeObjectURL(planPreviewUrl); planPreviewUrl = null; }
      throw Object.assign(new Error(data.error || 'This does not look like a floor plan.'), { plain: true });
    }
    if (res.status === 429) throw Object.assign(new Error(data.error || 'Please try again later.'), { plain: true });
    if (!res.ok) throw new Error(data.error || 'failed');

    const found = (data.rooms || []).map((r) => ({
      id: uid(),
      type: ROOM_TYPES.includes(r.type) ? r.type : 'Other',
      name: r.name || r.type || '',
      sqm: typeof r.area_sqm === 'number' && r.area_sqm > 0 ? Math.round(r.area_sqm * 10) / 10 : null,
      source: 'ai',
      basis: r.size_basis || (typeof r.area_sqm === 'number' ? 'guess' : 'none'),
      confidence: r.confidence || 'medium',
    }));
    state.readWithSqm = unitSqm();
    if (pendingThumb) state.planThumb = pendingThumb;
    state.rooms = [...found, ...state.rooms.filter((r) => r.source !== 'ai')];
    state.aiNotes = data.notes || '';
    setStatus(found.length
      ? `We found ${found.length} space${found.length > 1 ? 's' : ''}. Please check them below.`
      : 'We could not pick out any rooms from this plan. You can add them yourself below.', found.length ? 'ok' : 'warn');
  } catch (err) {
    const msg = err.plain ? `${err.message}` : err.message === 'not-deployed' || err instanceof TypeError
      ? 'Automatic reading is not available right now. You can add your rooms yourself below.'
      : `Sorry, we could not read this plan (${err.message}). You can add your rooms yourself below.`;
    setStatus(msg, 'warn');
  } finally {
    reading = false;
    save(); render();
  }
}

/* ---------- Events ---------- */

const app = document.getElementById('app');

app.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const { action, value } = el.dataset;
  switch (action) {
    case 'property':
      if (state.property !== value) { state.property = value; state.subtype = null; state.finish = null; }
      if (!state.unitSize) state.unitMeasure = value === 'HDB' ? 'sqm' : 'sqft';
      break;
    case 'subtype':
      state.subtype = value;
      if (!FINISHES_FOR[`${state.property}:${value}`].includes(state.finish)) state.finish = null;
      break;
    case 'finish': state.finish = value; break;
    case 'measure':
      // Convert the number already typed so the size itself does not change.
      if (state.unitSize && state.unitMeasure && state.unitMeasure !== value) {
        const v = Number(state.unitSize);
        state.unitSize = String(Math.round((value === 'sqm' ? v / SQFT_PER_SQM : v * SQFT_PER_SQM) * (value === 'sqm' ? 10 : 1)) / (value === 'sqm' ? 10 : 1));
      }
      state.unitMeasure = value;
      break;
    case 'remove-plan':
      if (planPreviewUrl) URL.revokeObjectURL(planPreviewUrl);
      planFile = null; planPreviewUrl = null; state.plan = null; state.planThumb = null; state.rooms = []; state.aiNotes = ''; setStatus('');
      break;
    case 'read-plan': readPlan(); return;
    case 'add-room':
      state.rooms.push({ id: uid(), type: 'Bedroom', name: '', sqm: null, source: 'manual' });
      break;
    case 'remove-room': {
      const id = el.closest('.room-row').dataset.id;
      state.rooms = state.rooms.filter((r) => r.id !== id);
      break;
    }
    case 'next': goTo(state.step + 1); return;
    case 'back': goTo(state.step - 1); return;
    case 'reno-toggle': {
      const r = state.reno.find((x) => x.id === el.dataset.id);
      if (r) r.on = !r.on;
      break;
    }
    case 'reno-remove':
      state.reno = state.reno.filter((x) => x.id !== el.dataset.id);
      break;
    case 'reno-add': {
      const type = document.getElementById('new-room-type').value;
      const same = state.reno.filter((x) => x.type === type).length;
      state.reno.push({ id: uid(), type, name: same ? `${type} ${same + 1}` : type, sqm: null, on: true });
      break;
    }
    case 'tab':
      state.activeRoom = el.dataset.id;
      save(); render();
      document.querySelector('.room-tabs')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    case 'theme-all': {
      const t = document.getElementById('theme-all').value;
      chosenRooms().forEach((r) => { state.styles[r.id] = t; });
      break;
    }
    case 'downgrade':
      setItem(el.dataset.room, el.dataset.item, el.dataset.key, el.dataset.value);
      break;
    case 'submit-quote': submitQuote(el); return;
    case 'resubmit': break;
    default: return;
  }
  save(); render();
});

// Typing updates state without re-rendering, so the cursor stays put.
app.addEventListener('input', (e) => {
  if (e.target.id === 'budget') {
    const digits = e.target.value.replace(/\D/g, '').slice(0, 9);
    state.budget = digits;
    e.target.value = digits ? Number(digits).toLocaleString('en-SG') : '';
    save(); renderSummary();
    return;
  }
  if (e.target.id === 'unit-size') {
    let v = e.target.value.replace(/[^\d.]/g, '');
    v = v.replace(/(\..*)\./g, '$1').slice(0, 7);
    e.target.value = v;
    state.unitSize = v;
    if (!state.unitMeasure) state.unitMeasure = state.property === 'HDB' ? 'sqm' : 'sqft';
    const m = state.unitMeasure;
    document.getElementById('unit-convert').textContent = unitSqm()
      ? (m === 'sqft' ? `About ${unitSqm()} sqm` : `About ${Math.round(unitSqm() * SQFT_PER_SQM).toLocaleString('en-SG')} sq ft`) : '';
    save(); renderSummary();
    return;
  }
  if (e.target.dataset.railRoom || e.target.dataset.openhRoom) {
    const v = e.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1').slice(0, 5);
    e.target.value = v;
    const r = state.reno.find((x) => x.id === (e.target.dataset.railRoom || e.target.dataset.openhRoom));
    if (r) r[e.target.dataset.railRoom ? 'railM' : 'openH'] = v === '' ? null : Number(v);
    save(); renderSummary();
    return;
  }
  if (e.target.dataset.sizeRoom) {
    let v = e.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1').slice(0, 6);
    e.target.value = v;
    const r = state.reno.find((x) => x.id === e.target.dataset.sizeRoom);
    if (r) r.sqm = v === '' ? null : Number(v);
    save(); renderSummary();
    return;
  }
  const row = e.target.closest('.room-row');
  if (row && e.target.dataset.field) {
    const room = state.rooms.find((r) => r.id === row.dataset.id);
    if (!room) return;
    const f = e.target.dataset.field;
    room[f] = f === 'sqm' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value;
    if (f === 'sqm') room.basis = 'edited';
    if (f === 'sqm') {
      row.querySelector('.sqft').textContent = room.sqm ? Math.round(room.sqm * SQFT_PER_SQM).toLocaleString('en-SG') + ' sq ft' : '';
    }
    save(); renderSummary();
  }
});

// Re-render after a size edit finishes, to refresh the total.
app.addEventListener('change', (e) => {
  const t = e.target;
  if (t.type === 'file') { acceptFile(t.files[0]); return; }
  if (t.dataset.item && t.dataset.room) {
    if (t.type === 'checkbox') setItem(t.dataset.room, t.dataset.item, 'on', t.checked);
    else setItem(t.dataset.room, t.dataset.item, t.dataset.key, t.dataset.key === 'condition' ? Number(t.value) : t.value);
    save(); render(); return;
  }
  if (t.dataset.sizeRoom || t.dataset.railRoom || t.dataset.openhRoom) { render(); return; }
  if (t.dataset.themeRoom) { state.styles[t.dataset.themeRoom] = t.value; save(); render(); return; }
  if (t.id === 'budget' && state.step > 0) { render(); return; }
  if (e.target.dataset.field === 'sqm' || e.target.dataset.field === 'type' || e.target.id === 'unit-size') render();
});

// Drag and drop onto the upload area
app.addEventListener('dragover', (e) => {
  const dz = e.target.closest('#dropzone');
  if (dz) { e.preventDefault(); dz.classList.add('drag'); }
});
app.addEventListener('dragleave', (e) => {
  const dz = e.target.closest('#dropzone');
  if (dz) dz.classList.remove('drag');
});
app.addEventListener('drop', (e) => {
  const dz = e.target.closest('#dropzone');
  if (!dz) return;
  e.preventDefault();
  dz.classList.remove('drag');
  const file = e.dataTransfer.files[0];
  if (Auth.user) { acceptFile(file); return; }
  Auth.require('plan').then((ok) => { if (ok) acceptFile(file); });
});

// Uploading a floor plan needs a sign-in: catch the click before the file picker opens.
app.addEventListener('click', (e) => {
  if (Auth.user || !e.target.closest('#dropzone')) return;
  e.preventDefault();
  Auth.require('plan').then((ok) => {
    if (!ok) return;
    render();
    const input = document.getElementById('plan-input');
    if (input) input.click(); // may be blocked by the browser; the client can then click again
  });
}, true);

const planDialog = document.getElementById('plan-dialog');
document.addEventListener('click', (e) => {
  const img = e.target.closest('[data-open-image]');
  if (img) {
    document.getElementById('plan-dialog-img').src = img.dataset.openImage;
    planDialog.showModal();
  } else if (e.target.closest('[data-open-plan]')) {
    document.getElementById('plan-dialog-img').src = state.planThumb || '';
    planDialog.showModal();
  }
  else if (e.target.closest('[data-close-plan]') || e.target === planDialog) planDialog.close();
});

document.getElementById('steps').addEventListener('click', (e) => {
  const b = e.target.closest('[data-action="goto"]');
  if (b && !b.disabled) goTo(Number(b.dataset.step));
});

document.addEventListener('toggle', (e) => { if (e.target.id === 'quote-more') quoteOpen = e.target.open; }, true);
// Open every "What is included" section so the printed quote is complete.
window.addEventListener('beforeprint', () => document.querySelectorAll('#quote details').forEach((d) => { d.open = true; }));

document.getElementById('reset').addEventListener('click', () => {
  if (isLocked()) return;
  if (!confirm('Clear your answers and start again?')) return;
  if (planPreviewUrl) URL.revokeObjectURL(planPreviewUrl);
  planFile = null; planPreviewUrl = null; setStatus('');
  state = blank(); save(); render();
});

document.getElementById('account-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  setAccountMenu(document.getElementById('account-panel').hidden);
});
document.getElementById('account-panel').addEventListener('click', (e) => {
  const act = e.target.closest('[data-menu]');
  if (!act) return;
  setAccountMenu(false);
  if (act.dataset.menu === 'sign-in') Auth.open('header', 'signin');
  if (act.dataset.menu === 'sign-out') Auth.signOut();
  if (act.dataset.menu === 'reset') document.getElementById('reset').click();
});
document.addEventListener('click', (e) => { if (!e.target.closest('#account-menu')) setAccountMenu(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setAccountMenu(false); });

document.getElementById('auth-area').addEventListener('click', (e) => {
  if (e.target.id === 'sign-in') Auth.open('header', 'signin');
  if (e.target.id === 'sign-out') Auth.signOut();
});

// Re-draw when the client signs in or out. Signing out on the quote step goes back a step.
Auth.onChange(() => {
  // A submitted plan belongs to the account: clear it from this browser on sign-out.
  if (!Auth.user && isLocked()) { state = blank(); save(); }
  if (state.step === QUOTE_STEP && !Auth.user) { state.step = QUOTE_STEP - 1; save(); }
  render();
  syncLock();
});
Auth.ready.then(syncLock);

render();

// "Sign in" on the main site links here with #signin.
Auth.ready.then(() => {
  if (location.hash !== '#signin') return;
  history.replaceState(null, '', location.pathname + location.search);
  if (!Auth.user) Auth.open('header', 'signin');
});
