# Frank Space

Landing page for Frank Space, an interior design firm.
Tagline: **Just being Frank, from start to finish.**

The page walks a visitor through the six stages of a renovation and shows which of the three promises (budget protection, predictable timeline, better planning) each stage protects.

## Structure

- `index.html`: the page (hero, three promises, six-stage journey, overview graphics, contact section)
- `styles.css`: styling, palette taken from the brand graphics (navy, coral, mustard)
- `script.js`: mobile menu, stage tracker, scroll reveals
- `assets/`: hero photo (hero-640 and hero-1000, WebP with JPEG fallback) and theme photos for the planner
- `planner.html`, `planner.css`, `planner.js`: the six-step budget planner (home, rooms, scope of works, design themes, budget allocation, quote). Served at `/planner`.
- `rates.js`: **edit this to change prices, work items, design themes and contact details.** The prices in it are the illustrative demo rates from the original prototype, not Frank Space's rate card.
- `vercel.json`: turns on clean addresses, so `/planner.html` is served as `/planner`.
- `api/read-floorplan.js`: Vercel serverless function that sends an uploaded floor plan to Gemini and returns the rooms and sizes it finds

## Deploying on Vercel, with Gemini floor plan reading

1. In Vercel, choose **Add New > Project** and import this GitHub repository. Framework preset: **Other**. No build command or output directory is needed.
2. Before or after the first deploy, open **Project Settings > Environment Variables** and add:
   - `GEMINI_API_KEY`: your Gemini API key. Tick Production and Preview.
   - `GEMINI_MODEL` (optional): the Gemini model to use. If not set, the function uses the default named at the top of `api/read-floorplan.js`. Check that this model name is still offered in Google AI Studio.
3. Redeploy (**Deployments > ... > Redeploy**). Environment variable changes only apply to new deployments.
4. Open `/planner.html` on the live site, upload a floor plan and press **Read my floor plan**. If it fails, check **Logs** for the deployment in Vercel; the function logs Gemini errors there.

The key is only ever read on the server. Never put it in the code or commit it. `.env` files are already in `.gitignore`.

Limits: PDFs must be under 3 MB because Vercel caps request bodies at 4.5 MB. Images are scaled down in the browser before upload, so most phone photos and screenshots are fine.

Cost control: anyone who finds the planner can call the function, and each call uses your Gemini quota. Set a budget alert or quota cap in Google Cloud for the key.

Opening `planner.html` straight from your computer works for everything except floor plan reading, which needs the Vercel function. It then falls back to manual room entry.

## Run locally

It is a static site with no build step. Open `index.html` in a browser, or serve the folder:

```bash
python3 -m http.server 8000
```

## Before going live

- **Contact details:** set `CONTACT` in `rates.js` (used on the quote page; the email button stays disabled until it is set), and in `index.html` replace `[PHONE]` and `[EMAIL]` in the contact section. Each appears twice: once in the link (`tel:` / `mailto:`) and once as visible text. Write the phone link without spaces, for example `tel:+6561234567`.
- **Contact details:** add phone, WhatsApp, email, address and business registration details to the footer.
- **Rate card:** replace the illustrative prices in `rates.js` with real ones. Clients see every price as final, with no tag. Items still on a made-up rate are marked `placeholder: true` in `rates.js` (balcony items, kitchen per-unit rates, wardrobe rate per ft run): search for it, put in your real rate, then delete the marker.
- **Size-based carpentry:** kitchen cabinets assume 30% of the kitchen floor and bedroom wardrobes 20% of the bedroom floor, both 600 mm deep. Change `SIZING` in `rates.js` to adjust.
- **Content check:** confirm the stage descriptions match how Frank Space actually works, especially permits, payment milestones and warranty terms.

## Sign-in (Supabase)

- Uploading a floor plan and opening "Your quote" need a free sign-in. Clients enter their email and get a 6-digit code (and a link).
- Supabase project: `frankspace` (Singapore). The project URL and publishable key are in `auth.js` and `api/_auth.js`. They are public by design; the database only lets a signed-in client read and save their own quotes.
- Every quote a signed-in client opens is saved to the `quotes` table (email, reference, total, full plan, quote text). See it in Supabase: Table Editor, `quotes`.
- The floor plan reader (`/api/read-floorplan`) refuses requests without a valid sign-in, so strangers cannot use your Gemini key.

Before going live, in the Supabase dashboard:
1. Authentication, URL Configuration: set Site URL to your live address and add it under Redirect URLs.
2. Authentication, Emails: in the "Magic Link" and "Confirm signup" templates add the line `Your code: {{ .Token }}` so clients get a code as well as a link.
3. Authentication, Emails, SMTP: connect your own email sender. Supabase's built-in sender allows only a few emails an hour.
