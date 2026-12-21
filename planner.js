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
const FINISHES_FOR = {
  'HDB:BTO': ['bare', 'new', 'mix', 'unsure'],
  'HDB:Resale': ['good', 'worn', 'mix', 'unsure'],
  'HDB:Existing': ['good', 'worn', 'mix', 'unsure'],
  'Condo:TOP': ['new', 'mix', 'unsure'],
  'Condo:Existing': ['good', 'worn', 'mix', 'unsure'],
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
  rooms: [],             // { id, type, name, sqm, source: 'ai' | 'manual', basis, confidence }
  aiNotes: '',
});
let state;
try { state = { ...blank(), ...JSON.parse(localStorage.getItem(STORE_KEY) || '{}') }; } catch { state = blank(); }

let planFile = null;        // the File object, kept in memory only
let planPreviewUrl = null;
let reading = false;
let status = { text: '', kind: '' };

const save = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch { /* storage full or blocked */ } };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => 'S$' + Math.round(n).toLocaleString('en-SG');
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
    const preview = planPreviewUrl
      ? (state.plan.type === 'application/pdf'
        ? `<div class="preview"><embed src="${planPreviewUrl}" type="application/pdf"></div>`
        : `<div class="preview"><img src="${planPreviewUrl}" alt="Your uploaded floor plan"></div>`)
      : '';
    fileBlock = `
      <div class="file-row">
        <span class="file-name">${esc(state.plan.name)}<small>${fmtSize(state.plan.size)}${planFile ? '' : ' · upload again to view or re-read'}</small></span>
        <button type="button" class="link-btn" data-action="remove-plan">Remove</button>
      </div>
      ${preview}
      ${planFile ? `
      <div class="read-row">
        <button type="button" class="btn" data-action="read-plan" ${reading ? 'disabled' : ''}>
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

function actionsBlock() {
  const ready = state.property && state.subtype && state.finish;
  return `
  <div class="planner-actions">
    <p id="continue-note">${ready ? '' : 'Choose your home type and current finishes to continue.'}</p>
    <button type="button" class="btn" data-action="continue" ${ready ? '' : 'disabled'}>Continue to rooms &rarr;</button>
  </div>`;
}

function renderSummary() {
  const p = state.property ? PROPERTY[state.property] : null;
  const s = p && state.subtype ? p.subtypes.find((x) => x.id === state.subtype) : null;
  const total = state.rooms.reduce((a, r) => a + (Number(r.sqm) || 0), 0);
  const rows = [
    ['Home', p ? (s ? `${p.label}, ${s.label}` : p.label) : null],
    ['Current finishes', state.finish ? FINISHES[state.finish].label : null],
    ['Reference budget', state.budget ? money(state.budget) : null],
    ['Unit size', unitSqm() ? `${unitSqm()} sqm (${Math.round(unitSqm() * SQFT_PER_SQM).toLocaleString('en-SG')} sq ft)` : null],
    ['Floor plan', state.plan ? state.plan.name : null],
    ['Spaces', state.rooms.length ? `${state.rooms.length} room${state.rooms.length > 1 ? 's' : ''}${total ? `, ${total.toFixed(1)} sqm` : ''}` : null],
  ];
  document.getElementById('summary').innerHTML = rows.map(([k, v]) =>
    `<div><dt>${k}</dt><dd class="${v ? '' : 'empty'}">${v ? esc(v) : 'Not set yet'}</dd></div>`).join('');
}

function render() {
  document.getElementById('app').innerHTML =
    propertyPanel() + finishesPanel() + budgetPanel() + unitSizePanel() + floorPlanPanel() + actionsBlock();
  renderSummary();
}

/* ---------- Floor plan handling ---------- */

function setStatus(text, kind = 'info') { status = { text, kind }; }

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
  setStatus('');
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
  reading = true;
  setStatus('This usually takes a few seconds.', 'info');
  render();
  try {
    const payload = planFile.type === 'application/pdf' ? await pdfToBase64(planFile) : await imageToBase64(planFile);
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, property: state.property, subtype: state.subtype, unitSqm: unitSqm() }),
    });
    if (res.status === 404) throw new Error('not-deployed');
    const data = await res.json().catch(() => ({}));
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
    state.rooms = [...found, ...state.rooms.filter((r) => r.source !== 'ai')];
    state.aiNotes = data.notes || '';
    setStatus(found.length
      ? `We found ${found.length} space${found.length > 1 ? 's' : ''}. Please check them below.`
      : 'We could not pick out any rooms from this plan. You can add them yourself below.', found.length ? 'ok' : 'warn');
  } catch (err) {
    const msg = err.message === 'not-deployed' || err instanceof TypeError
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
      planFile = null; planPreviewUrl = null; state.plan = null; state.rooms = []; state.aiNotes = ''; setStatus('');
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
    case 'continue':
      document.getElementById('continue-note').textContent = 'Step 2, choosing rooms, is the next part we are building.';
      return;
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
  if (e.target.type === 'file') { acceptFile(e.target.files[0]); return; }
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
  acceptFile(e.dataTransfer.files[0]);
});

document.getElementById('reset').addEventListener('click', () => {
  if (!confirm('Clear your answers and start again?')) return;
  if (planPreviewUrl) URL.revokeObjectURL(planPreviewUrl);
  planFile = null; planPreviewUrl = null; setStatus('');
  state = blank(); save(); render();
});

render();
