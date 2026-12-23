/*
  The client journey after the budget planner. Shared by the planner page (client view)
  and the admin dashboard. Stage numbers match public.journeys.stage in Supabase:
  1 budget planner, 2 permits and preparation, 3 construction and build,
  4 inspection and handover, 5 moving in. A stage opens when Frank Space approves it.
*/
const JOURNEY = [
  { n: 1, id: 'planner', name: 'Budget planner', short: 'Planner' },
  {
    n: 2, id: 'permits', name: 'Permits & preparation', short: 'Permits',
    lead: 'Your quote is signed. We sort out approvals and get everything ready before work starts.',
    steps: [
      'We meet to go through your quote line by line and confirm every detail.',
      'You sign the quote. This is what unlocks this stage.',
      'Where your works need approval, we apply for it: a renovation permit from HDB for HDB flats, or approval from your condo management (MCST) for condos. Some managements also ask for a renovation deposit.',
      'We agree a work schedule with you and order the materials that take longest to arrive.',
      'We let your neighbours know when works will start.',
    ],
    you: [
      'Your keys, or a date when we can get into your home.',
      'For condos: any renovation form your management asks the owner to sign.',
      'Final choices on finishes we have marked to confirm.',
    ],
  },
  {
    n: 3, id: 'build', name: 'Construction & build', short: 'Build',
    lead: 'Works are underway. We keep you posted at every step.',
    steps: [
      'We protect floors, lifts and common areas before any work starts.',
      'Hacking and removal of old finishes, where it is in your scope.',
      'Wet works, wiring and plumbing.',
      'Ceilings, flooring and tiling.',
      'Carpentry is made off site and installed.',
      'Painting, then lights, fittings and fixtures.',
    ],
    you: [
      'Tell us early if you want to change anything. We quote every change in writing before we do it.',
      'Join us on site when we ask you to check something.',
    ],
  },
  {
    n: 4, id: 'handover', name: 'Inspection & handover', short: 'Handover',
    lead: 'Your home is nearly done. We check it together and fix anything that is not right.',
    steps: [
      'We walk through your home with you, room by room.',
      'Anything not right goes on a defects list, and we fix it.',
      'Final cleaning, if it is in your scope.',
      'We hand over your keys, the warranty documents and the care guides for your finishes.',
    ],
    you: [
      'Walk through the home with us and point out anything you are not happy with.',
      'Sign off the handover once the defects list is cleared.',
    ],
  },
  {
    n: 5, id: 'movein', name: 'Moving in', short: 'Move in',
    lead: 'Welcome home. We are still here if anything comes up.',
    steps: [
      'Book your movers and your internet and utilities set-up.',
      'Air the home for a few days after painting and carpentry before you move in.',
      'Keep the warranty documents and care guides we gave you at handover.',
    ],
    you: [
      'Tell us about anything that comes up after you move in, and we will arrange a visit.',
    ],
  },
];
const JOURNEY_LAST = JOURNEY.length;

/*
  Documents Frank Space uploads for a client from the admin page (signed quote,
  3D designs and so on). Ids match public.client_documents.category in Supabase.
*/
const DOC_TYPES = [
  { id: 'signed_quote', name: 'Signed quote' },
  { id: 'design_3d', name: '3D design' },
  { id: 'drawings', name: 'Drawings & layouts' },
  { id: 'permits', name: 'Permits & approvals' },
  { id: 'variations', name: 'Variation orders' },
  { id: 'invoices', name: 'Invoices & receipts' },
  { id: 'handover', name: 'Handover & warranty' },
  { id: 'other', name: 'Other' },
];
const DOC_BUCKET = 'client-docs';
const DOC_MAX_BYTES = 50 * 1024 * 1024;
const DOC_ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.heic,.mp4';
const docTypeName = (id) => (DOC_TYPES.find((t) => t.id === id) || DOC_TYPES[DOC_TYPES.length - 1]).name;
const docSize = (b) => (b == null ? '' : b > 1024 * 1024 ? (b / 1024 / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
// Opens a private file in a new tab. The tab opens first so pop-up blockers allow it.
async function openDoc(path) {
  const w = window.open('', '_blank');
  const { data, error } = await Auth.db.storage.from(DOC_BUCKET).createSignedUrl(path, 600);
  if (error || !data) { if (w) w.close(); alert('We could not open this file just now. Please try again.'); return; }
  if (w) w.location = data.signedUrl; else location.href = data.signedUrl;
}

/*
  Timeline milestones per stage (public.milestones in Supabase). Admins write each one with a
  description, a start date and an end date, and mark it done; clients see them on each stage page.
*/
const todayISO = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD in the viewer's time zone
const fmtDay = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
function milestoneDates(m) {
  if (m.start_on && m.end_on && m.start_on !== m.end_on) return `${fmtDay(m.start_on)} to ${fmtDay(m.end_on)}`;
  if (m.start_on && !m.end_on) return `From ${fmtDay(m.start_on)}`;
  if (m.start_on || m.end_on) return fmtDay(m.end_on || m.start_on);
  return 'Dates to be confirmed';
}
function milestoneStatus(m) {
  const today = todayISO();
  const end = m.end_on || m.start_on;
  if (m.done_on) return { kind: 'done', label: `Done ${fmtDay(m.done_on)}` };
  if (!end) return { kind: 'tbc', label: 'Dates to be confirmed' };
  if (!m.end_on) return m.start_on <= today ? { kind: 'now', label: 'In progress' } : { kind: 'due', label: 'Planned' }; // open-ended
  if (end < today) return { kind: 'late', label: 'Behind plan' };
  if ((m.start_on || end) <= today) return { kind: 'now', label: 'In progress' };
  return { kind: 'due', label: 'Planned' };
}
const sortMilestones = (list) => [...list].sort((a, b) => String(a.start_on || a.end_on || '9999').localeCompare(String(b.start_on || b.end_on || '9999')) || (a.sort - b.sort) || a.created_at.localeCompare(b.created_at));
