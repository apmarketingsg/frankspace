'use strict';
/*
  Frank Space planner: rates, themes and contact details.

  Everything a non-developer may need to change lives in this file.
  The prices below are the ILLUSTRATIVE demo rates from the original HDB
  renovation prototype. Replace them with Frank Space's own rate card
  before going live.
*/

// Contact details used on the quote page. Replace both placeholders.
const CONTACT = {
  phone: '[PHONE]',   // shown on the quote, e.g. '+65 6123 4567'
  email: '[EMAIL]',   // quotes are emailed here, e.g. 'enquiries@frankspace.sg'
};

// Pricing adjustments
const PREMIUM_FACTOR = 1.4;   // Premium quality level, applied to 'grade' and 'floor' items
// Flooring works scope. The client picks one per flooring item.
const CONDITIONS = ['To lay new', 'To overlay', 'To hack and replace'];
const DECKING = 'To install decking'; // extra works scope, only on items with a "decking" rate
// What each works scope adds to "What is included" (same order as CONDITIONS, then decking).
const WORKS_SCOPE = [
  ['Prepare the bare or unfinished surface'],
  ['Check the existing finish is sound and level, then prepare it for overlay'],
  ['Hack and remove the existing finish and screed; dispose of debris'],
  ['Decking on supports above the existing floor, removable over the floor drain'],
];
// Extra lines for wet areas (kitchen, balcony): waterproofing by works scope.
const WET_SCOPE = [
  ['Check of existing waterproofing; new membrane and 24-hour flood test where none is in place'],
  ['Tap test for hollow or loose tiles; existing waterproofing kept in place'],
  ['New waterproofing membrane, turned up at the walls and door threshold', '24-hour flood test before tiling'],
  ['Existing floor and waterproofing left undisturbed'],
];
const WET_NOTES = [
  'Waterproofing is checked first, and added with a flood test if the surface has none.',
  'Your existing waterproofing stays in place. If the old tiles are hollow or leaking, we will advise after the site visit.',
  'Hacking off old tiles damages the waterproofing underneath, so a new membrane and flood test are included.',
  'The existing floor is not disturbed, so no new waterproofing is needed. The floor drain stays reachable for cleaning.',
];
const CONDITION_FACTOR = [1, 0.92, 1.32]; // matches CONDITIONS, applied to flooring prices

/*
  Size-based estimates. Built-in carpentry is priced from the room's floor size:
    footprint  = floor area x share            (the floor the carpentry stands on)
    run length = footprint / depthM            (then shown in ft run)
  Kitchen: countertop runs the same length as the cabinets; backsplash area =
  cabinet length x backsplashHeightM; flooring = the whole kitchen floor.
  Bedrooms: wardrobe run length as above, full height.
*/
const SIZING = {
  kitchen: { label: 'cabinets', share: 0.30, depthM: 0.6, backsplashHeightM: 0.6 },
  wardrobe: { label: 'built-in wardrobes', share: 0.20, depthM: 0.6 },
};

/*
  Work items per room category.
  Each item: [id, name, price, kind, included scope, extras]
  kind:
    'grade'  = Standard/Premium choice; price is the Standard price in S$
    'floor'  = grade plus existing floor condition
    'toggle' = one fixed price
    'choice' = the client picks one named option; price is { 'Option name': S$, ... }
    'measured' = price is per unit; quantity comes from the room size (extras: measure, unit, grade, condition)
  extras (optional): { note: 'shown to the client under the item', placeholder: true }
    placeholder: true tags the price on screen as a placeholder. Remove it once the real rate is in.
*/
const PAINT = ['Surface preparation and protection', 'Supply of selected paint and consumables', 'Painting of agreed wall and ceiling surfaces', 'Touch-ups and clean-up'];
const FLOOR = ['Site protection and preparation', 'Selected floor finish and consumables', 'Laying or installation, and finishing', 'Debris removal where applicable'];
const WARDROBE = ['Site measurement', 'Supply of selected cabinet materials and standard hardware', 'Wardrobe fabrication', 'Delivery, installation and adjustment'];
const DOOR = ['Removal of existing door where required', 'Installation of replacement door and standard hardware', 'Alignment and finishing'];
const WC = ['Removal of existing fixtures where applicable', 'Installation of customer-supplied WC and basin, or ready-made vanity and basin set', 'Basic connection to existing plumbing points', 'Leak and function testing; fixture purchase excluded'];
const SHOWER = ['Removal of existing shower fittings where applicable', 'Installation of customer-supplied shower fittings', 'Basic connection to existing plumbing points', 'Leak and function testing; fittings purchase excluded'];
const VANITY = ['Site measurement', 'Selection of cabinet colours and finishes', 'Supply of selected cabinetry materials and standard hardware', 'Custom fabrication and installation', 'Basin and tap purchase excluded'];
const BATH_TILES = ['Protection and preparation of floor and wall surfaces', 'Supply of selected tiles and consumables', 'Installation, grouting and finishing', 'Waterproofing where required and permitted', 'Debris removal where applicable'];

const CATALOGUE = {
  living: [
    ['paint', 'Painting', 850, 'grade', PAINT],
    ['floor', 'Flooring', 3200, 'floor', FLOOR],
  ],
  // Works for the whole home, shown as its own tab after the rooms. Ticked by default.
  home: [
    ['clean', 'Post-renovation cleaning', 888, 'toggle', [
      'Removal of renovation dust and debris from all rooms',
      'Cleaning of floors, walls, windows, grilles and tracks',
      'Wipe-down of carpentry inside and out, kitchen and bathrooms',
      'Done once all works are complete, before handover',
    ], { defaultOn: true }],
  ],
  // Bedroom wardrobes are priced per ft run from the bedroom's floor size (see SIZING).
  // PLACEHOLDER rate S$270 per ft run: chosen so the size-based price lands close to the
  // prototype's fixed wardrobe prices (S$3,600 master, S$2,900 common) for a 12 sqm master
  // and 10 sqm common bedroom. Replace with your real rate, then delete "placeholder: true".
  master: [
    ['paint', 'Painting', 650, 'grade', PAINT],
    ['floor', 'Flooring', 1800, 'floor', FLOOR],
    ['wardrobe', 'Built-in wardrobe (full height)', 270, 'measured', WARDROBE, { measure: 'wardrobeRun', unit: 'ft run', grade: true, placeholder: true }],
    ['door', 'Door replacement', 750, 'toggle', DOOR],
  ],
  common: [
    ['paint', 'Painting', 600, 'grade', PAINT],
    ['floor', 'Flooring', 1600, 'floor', FLOOR],
    ['wardrobe', 'Built-in wardrobe (full height)', 270, 'measured', WARDROBE, { measure: 'wardrobeRun', unit: 'ft run', grade: true, placeholder: true }],
    ['door', 'Door replacement', 750, 'toggle', DOOR],
  ],
  // Kitchen: carpentry, countertop, backsplash and flooring are priced from the kitchen's
  // floor size (see SIZING). PLACEHOLDER unit rates: replace with real ones,
  // then delete "placeholder: true".
  kitchen: [
    ['cab', 'Kitchen cabinets (top and bottom)', 400, 'measured', ['Site measurement and layout confirmation', 'Selection of cabinet colours and finishes', 'Supply of selected cabinet materials and standard hardware', 'Cabinet fabrication', 'Delivery, installation and adjustments'],
      { measure: 'cabinetRun', unit: 'ft run', grade: true, placeholder: true }],
    ['counter', 'Countertop', 150, 'measured', ['Site measurement and templating', 'Supply of selected countertop material', 'Cutting and fabrication', 'Installation, sealing and finishing'],
      { measure: 'cabinetRun', unit: 'ft run', grade: true, placeholder: true }],
    ['backsplash', 'Backsplash', 25, 'measured', ['Surface preparation', 'Supply of selected backsplash finish', 'Installation, grouting or sealing and finishing'],
      { measure: 'backsplash', unit: 'sq ft', placeholder: true }],
    ['floor', 'Flooring', 12, 'measured', FLOOR,
      { measure: 'floor', unit: 'sq ft', grade: true, condition: true, wet: true, placeholder: true }],
    ['sink', 'Kitchen sink installation (labour only)', 420, 'toggle', ['Removal of existing sink where applicable', 'Installation of customer-supplied kitchen sink', 'Basic connection to existing supply and waste points', 'Testing for leaks; sink and tap purchase excluded']],
    ['paint', 'Painting', 700, 'grade', PAINT],
  ],
  // PLACEHOLDER PRICES: the balcony rates below are round numbers to make the planner work.
  // Replace them with Frank Space's real rates, then delete "placeholder: true".
  balcony: [
    // Same as the kitchen flooring (per sq ft, waterproofing by works scope), plus decking.
    // Decking rate: the old placeholder priced decking at twice an overlay of tiles,
    // so S$22 is about 2 x the overlay rate (S$12 x 0.92). Replace with your real rate.
    ['bfloor', 'Balcony flooring', 12, 'measured', FLOOR, {
      measure: 'floor', unit: 'sq ft', grade: true, condition: true, wet: true, decking: 22, placeholder: true,
      note: 'Tiles are the practical choice: non-slip outdoor tiles. Composite decking gives a warm wood look but, unlike real timber, does not rot, warp or need oiling in our rain and humidity. Leave this unticked to keep your existing floor.',
    }],
    ['zip', 'Zip blinds', { 'Manual': 1500, 'Motorised': 2500 }, 'choice', [
      'Site measurement of the balcony opening',
      'Supply of outdoor zip-track blinds in the selected fabric and colour',
      'Installation of side tracks, bracket fixing and sealing',
      'Testing and handover',
    ], { placeholder: true, note: 'Keeps out rain and sun while you keep the view. The final price depends on the width and height of your balcony opening, measured on site. Condo management may need to approve the colour and fixing.' }],
    ['bpaint', 'Painting (weather-resistant)', 500, 'toggle', [
      'Surface preparation and protection',
      'Supply of exterior-grade, weather-resistant paint',
      'Painting of balcony walls and ceiling',
      'Touch-ups and clean-up',
    ], { placeholder: true }],
    ['bfeature', 'Feature wall cladding', 1000, 'grade', [
      'Site measurement',
      'Supply of timber-look or stone-look outdoor cladding panels',
      'Installation on one wall, with edge trims',
    ], { placeholder: true, note: 'Standard is a timber-look panel; Premium covers stone-look or larger walls.' }],
    ['grille', 'Invisible grilles', 1000, 'toggle', [
      'Site measurement',
      'Supply and installation of invisible grille cables and tracks',
      'Tension check and safety test',
    ], { placeholder: true, note: 'Popular for child and pet safety. Final price depends on the balcony width, confirmed when we measure on site.' }],
  ],
  bath: [
    ['wc', 'WC and basin installation (labour only)', 600, 'toggle', WC],
    ['shower', 'Shower fittings installation (labour only)', 320, 'toggle', SHOWER],
    ['vanity', 'Custom vanity cabinet', 1300, 'grade', VANITY],
    ['tiles', 'Floor and wall finishes', 3800, 'floor', BATH_TILES],
  ],
};

// Which work list each room type uses. Types not listed are quoted after the site visit.
const ROOM_CATEGORY = {
  'Living & dining': 'living',
  'Master bedroom': 'master',
  'Bedroom': 'common',
  'Study': 'common',
  'Kitchen': 'kitchen',
  'Master bathroom': 'bath',
  'Bathroom': 'bath',
  'Balcony': 'balcony',
};

// Extra guidance shown on the scope of works page for a room category
const ROOM_NOTES = {
  balcony: {
    Condo: 'Most condos control changes that alter how the building looks from outside, such as balcony screens, grilles and sometimes flooring. Works need approval from your condo management (MCST) before they start; we help with the application. New flooring laid over old also raises the floor slightly, so we check the door threshold and drainage on site.',
    HDB: 'New flooring laid over old raises the floor slightly, so we check the door threshold and drainage on site. Works follow HDB guidelines.',
  },
};

// Rooms offered when no floor plan was read
const DEFAULT_ROOMS = {
  HDB: ['Living & dining', 'Master bedroom', 'Bedroom', 'Bedroom', 'Kitchen', 'Master bathroom', 'Bathroom'],
  Condo: ['Living & dining', 'Master bedroom', 'Bedroom', 'Kitchen', 'Master bathroom', 'Bathroom', 'Balcony'],
};

// Design themes.
// To show a photo: put the file in assets/themes/ and set image (e.g. 'assets/themes/japandi.jpg').
// Set credit to the photographer and source, e.g. 'Photo: Jane Tan on Unsplash'.
// Until a photo is set, the two colours are shown as a swatch instead.
const THEMES = [
  { id: 'unsure', name: 'Not sure yet', desc: 'Our designer will suggest options with you.', colours: ['#e9e4da', '#c9c1b3'], image: null, credit: '' },
  { id: 'modern', name: 'Modern', desc: 'Clean lines, neutral colours, sleek and practical.', colours: ['#d8d8d6', '#4a4f57'], image: 'assets/themes/modern.jpg', credit: 'Photo: Unsplash' },
  { id: 'minimalist', name: 'Minimalist', desc: 'Fewer things, hidden storage, calm open space.', colours: ['#f4f3ef', '#bdbab3'], image: 'assets/themes/minimalist.jpg', credit: 'Photo: Unsplash' },
  { id: 'scandi', name: 'Scandinavian', desc: 'Light woods, white walls, cosy textiles.', colours: ['#f1ece2', '#b9a58a'], image: 'assets/themes/scandi.jpg', credit: 'Photo: Unsplash' },
  { id: 'japandi', name: 'Japandi', desc: 'Japanese calm meets Scandi warmth. Natural materials, low furniture.', colours: ['#e6dccb', '#7d6a55'], image: 'assets/themes/japandi.jpg', credit: 'Photo: Unsplash' },
  { id: 'natural', name: 'Natural minimal', desc: 'Pale wood, white and beige, simple and functional.', colours: ['#f3ede2', '#d2bd9c'], image: 'assets/themes/natural.jpg', credit: 'Photo: Unsplash' },
  { id: 'industrial', name: 'Industrial', desc: 'Cement screed, exposed brick, black metal.', colours: ['#a19d97', '#3b3a39'], image: 'assets/themes/industrial.jpg', credit: 'Photo: Unsplash' },
  { id: 'contemporary', name: 'Contemporary', desc: 'Current trends, curved forms, statement lighting.', colours: ['#e7e2dc', '#8e7f75'], image: 'assets/themes/contemporary.jpg', credit: 'Photo: Unsplash' },
  { id: 'luxury', name: 'Modern luxury', desc: 'Marble, brass accents, a hotel-like finish.', colours: ['#efeae4', '#b08d57'], image: 'assets/themes/luxury.jpg', credit: 'Photo: Unsplash' },
  { id: 'midcentury', name: 'Mid-century modern', desc: 'Walnut, 1950s shapes, bold accent colours.', colours: ['#d9a45b', '#5a3b2a'], image: 'assets/themes/midcentury.jpg', credit: 'Photo: Unsplash' },
  { id: 'wabisabi', name: 'Wabi-sabi', desc: 'Textured walls, earthy tones, imperfect and handmade.', colours: ['#d9cdbd', '#8c7867'], image: 'assets/themes/wabisabi.jpg', credit: 'Photo: Unsplash' },
];

// Always excluded, plus extra lines added in planner.js based on selections
const BASE_EXCLUSIONS = [
  'Electrical works and lighting',
  'Air-conditioning',
  'False ceilings and feature walls',
  'Structural changes and wall demolition',
  'Plumbing alterations and relocation of pipework',
  'Spaces marked "priced after site visit", such as the service yard or A/C ledge',
  'Balcony glass screens or enclosures (zip blinds are listed separately)',
  'Bathroom shower screens',
  'Appliances and appliance installation',
  'Loose furniture and decor',
  'Permit and approval charges (HDB, condo management or other authorities)',
  'Works not selected in this plan',
];
