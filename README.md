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
- `confirmed-quote.js`: shared helpers and the printable layout for confirmed quotes.
- `admin-quote.js`: the confirmed quote editor on the admin page.
- `admin-accounts.js`: the Accounts tab on the admin page (edit and delete accounts), backed by `supabase/functions/accounts`.
- `quote.html`: the printable confirmed quotation (clients see issued versions; admins see drafts too).
- `journey-stages.js`, `journey.js`: the renovation stage tabs on the planner page and the text of each stage
- `admin.html`, `admin.css`, `admin.js`: the admin page at `/admin`, where Frank Space unlocks each client's next stage
- `rates.js`: item names, included scope, notes, design themes and contact details. **No prices.** Prices live in Supabase (see "Prices" below).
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
- **Rate card:** put your real prices into Supabase table `rate_items` and tick `confirmed` on each one. Rows with `confirmed` unticked are still illustrative.
- **Size-based carpentry:** kitchen cabinets assume 30% of the kitchen floor and bedroom wardrobes 20% of the bedroom floor, both 600 mm deep. Change `SIZING` in `rates.js` to adjust.
- **Content check:** confirm the stage descriptions match how Frank Space actually works, especially permits, payment milestones and warranty terms.

## Accounts (Supabase)

- Uploading a floor plan and opening "Your quote" need a free account. Clients register with their full name, mobile number, email and a password (at least 8 characters), then sign in with email and password.
- Supabase project: `frankspace` (Singapore). The project URL and publishable key are in `auth.js` and `api/_auth.js`. They are public by design; the database only lets a signed-in client read and save their own profile and quotes.
- Client details: Table Editor, `profiles` (name, phone, email). A database trigger fills it in when someone registers.
- Every quote a signed-in client opens is saved to the `quotes` table (name, phone, email, reference, total, full plan, quote text).
- The floor plan reader (`/api/read-floorplan`) refuses requests without a valid sign-in, so strangers cannot use your Gemini key.
- Forgotten passwords: "Forgot your password?" in the sign-in box (and on the admin sign-in) asks for the email and sends a reset link through the `accounts` Edge Function. The link opens the planner, where the client types a new password twice and stays signed in. The link works once and expires after 1 hour; each email gets at most 3 reset emails an hour, and the page never says whether an email has an account. The email goes out from Gmail if `GMAIL_USER` and `GMAIL_APP_PASSWORD` are set, otherwise Resend if `QUOTE_FROM_EMAIL` is on a verified domain, otherwise Supabase's own email service (which only delivers to your Supabase team members until custom SMTP is set). Set the secret `SITE_URL` when the domain changes (default `https://frankspace-lovat.vercel.app`).
- Accounts tab on `/admin`: every registered account with name, email, mobile, registration and last sign-in dates and what it holds. **Edit** changes name, mobile and email (the email is also the sign-in). **Delete** asks you to type the client's email, then removes the login, profile, saved plans (with the floor plan), quotes, submissions, stage, timeline, confirmed quotes, document records and every uploaded file. Admin accounts cannot be deleted there.

Settings in the Supabase dashboard:
1. Authentication, Sign In / Providers, Email: switch **Confirm email** off, so new clients are signed in straight away.
2. Authentication, Sign In / Providers, Email: switch on **Prevent use of leaked passwords** if your plan offers it (Supabase lists it for paid plans).
3. Authentication, URL Configuration: set Site URL to the live address. Only needed for the Supabase email fallback.

## Quote submissions ("Submit to Frank Space for discount")

- On "Your quote", the client presses **Submit to Frank Space for discount**. The browser turns the quote into a PDF (`vendor/html2pdf`, MIT licence) and sends it to the Supabase function `submit-quote` (code in `supabase/functions/submit-quote/`).
- The function checks the sign-in, takes the client's name and phone from their account, works the total out again from the private rate card (the email says whether it matches what the client saw), records the request in the `quote_submissions` table, and emails you with the PDF attached. Replying to the email goes straight to the client.
- The client also gets an email with the same PDF, saying their quote has gone to Frank Space with a request for a discount and that a consultant will get back to them for a friendly meetup. When they reply, it goes to `QUOTE_REPLY_TO` (or `QUOTE_TO_EMAIL` if that is not set).
- At most 5 submissions per client per hour.
- Requests are recorded in `quote_submissions` even if the email fails; `email_error` says why.

Email setup (Resend, free tier):
1. Sign up at resend.com **with the address that should receive the quotes**. Until you verify your own domain in Resend, it only delivers to that sign-up address.
2. Resend, API Keys: create a key with "Sending access".
3. Supabase, Edge Functions, Secrets: add `RESEND_API_KEY` (the key) and `QUOTE_TO_EMAIL` (where quotes go).
4. **Needed for the client's copy:** verify your domain in Resend (Domains, Add domain, then add the DNS records it shows), then add `QUOTE_FROM_EMAIL`, for example `Frank Space <quotes@yourdomain.sg>`. Until then Resend only delivers to your own sign-up address, so clients do not get their copy (`client_email_error` in `quote_submissions` shows why) and emails come from `onboarding@resend.dev`.
5. Optional: `QUOTE_REPLY_TO`, the address clients reach when they reply to their copy.

Client copy from Gmail (while there is no domain):
1. Google account, Security: switch on 2-Step Verification.
2. Google account, search "App passwords": create one called "Frank Space". Copy the 16-character password.
3. Supabase, Edge Functions, Secrets: add `GMAIL_USER` (the Gmail address) and `GMAIL_APP_PASSWORD` (the app password).
4. When both are set, client copies go out from that Gmail account; your own copy still comes through Resend. Delete the two secrets once your domain is verified in Resend, and client copies switch back to Resend.
5. Gmail limits how many emails an account can send per day, and the address clients see is the Gmail one.

## Renovation stages and the admin page

When a client signs in, or opens the planner already signed in, the page opens on the latest stage Frank Space has unlocked for them (Budget planner for a new client). A link to a stage, such as `planner.html#permits`, opens that stage instead, and returning to the browser tab keeps the stage they were reading.

The planner page has five tabs: Budget planner, Permits & preparation, Construction & build, Inspection & handover, and Moving in. The budget planner is always open. Each later tab stays greyed out and locked until Frank Space approves it.

To approve a stage, go to `/admin` and sign in with an admin account. It is the same email and password as a client account, but the account must be listed in the `admins` table in Supabase. Each client card shows their contact details, latest quote, submission date and current stage, with these actions:

- **Approve and unlock** opens the next stage for that client straight away. Use it once the quote is signed to open Permits & preparation, and so on.
- **Lock again** takes a client back one stage if you unlocked it by mistake.
- **Note to client** saves a short update that the client sees at the top of that stage's page, for example the date a permit was approved.
- **Documents for the client**: upload the signed quote, 3D designs, drawings, permits, variation orders, invoices, handover papers or anything else. Choose the type, give it a title the client will see, pick one or more files and press Upload. PDF, JPG, PNG, WebP, HEIC and MP4 are accepted, up to 50 MB each. **Open** checks a file and **Remove** deletes it.

- **Planner lock**: once a client submits their quote, their budget planner locks. They can view the quote but not change it, and "Start again" is hidden. The lock is kept in their account, so it holds on any device and after clearing the browser, and the quote keeps the prices it was submitted at even if you change the rate card later. If you agree changes with them, press **Reopen planner for changes** on their card. The planner opens with their submitted plan, and it locks again when they submit.
- **Timeline**: open it on a client card. Everything saves by itself when you leave a box (or press Enter), with a small "Saved" tick beside the row; there is no Save or Add button. Milestones can be added to the client's current stage only: that stage has one blank milestone row. Earlier stages keep their milestones (still editable, marked done or removed) but take no new ones, and a stage that is not unlocked yet is hidden unless it already has milestones. Type a description and it is added as a milestone, with any dates you have picked. A fresh blank row appears under it for the next one. Change a milestone's description or dates and it saves the same way; an end date before the start date is flagged in the row and not saved. Press **Done today** when it is finished (**Undo** if pressed by mistake), or **Remove** to delete it. Clients see the timeline on each open stage page, in date order, with each milestone shown as planned, in progress, behind plan (end date passed and not done), done, or dates to be confirmed. The card header warns when any milestone is behind plan.
- **Quote discussion milestone**: when a client submits their planner quote, the database adds a Budget planner milestone, "Schedule quote and discount discussion", starting on the submission date with no end date. Set its end date, or press **Done today**, as the discussion moves on. A resubmission after you reopen the planner does not add a second one while the first is still open.
- **Confirmed quote**: on a client card, press **Start from planner quote** (or **Start a blank quote**). The editor lists every planner line with its area, item, what is included (the planner's job scope) and amount, plus the home type, the property address, a design theme for each area (taken from the client's choices in the planner, shown under each area on the quotation; pick another from the list or type your own) and a "Not included" list taken from the planner. Drafts started before themes were kept fill them in from the planner quote when you open them; save to keep them. Change prices, add your own lines (for example electrical works), remove or reorder lines, add a discount with its own label, and edit the notes and terms. **Save draft** as you go; **Save and print preview** opens the quotation in a new tab. Clients cannot see drafts. **Issue to client** shows it in their Documents tab as "Awaiting your signature". An issued version cannot be edited or deleted (the database enforces this); press **New version from this** to make the next version (C2, C3 and so on). Print the issued version from **View and print**, have the client sign it, and upload the scan as a Signed quote. If a line's "what is included" box is empty (for example a version copied from one made before job scopes were carried over), press **Fill in empty "what is included" boxes from the planner quote**; lines are matched by area and item name.
- **Long lists**: clients and accounts show 20 at a time, newest first, with a **Show more** button and a count; searching or ticking "Submitted quotes only" starts again from the top. **Fold all** closes every open client card.
- **Folding**: each client card opens and closes from its name, and starts closed. Inside, the confirmed quote and documents sections fold too, and earlier quote versions sit under "Earlier versions". The admin page remembers what you opened until you reload it.

The planner total shows as "Planner estimate" because the signed quote you upload is the one that counts. When you approve Permits & preparation for a client with no signed quote uploaded, the page warns you first.

Clients see their files in a **Documents** tab next to the stages. It stays locked until you upload their first file. The signed quote sits at the top, and the other files are grouped by type, with previews for images. Files are kept in a private Supabase Storage bucket, `client-docs`, in one folder per client. Only that client and admins can open them, through links that expire after a few minutes.

To add another admin, have them register on the planner first, then run this in Supabase, SQL Editor, with their email:

```sql
insert into public.admins (user_id) select id from auth.users where lower(email) = lower('their@email.com');
```

The stage text clients see is in `journey-stages.js`. Row level security does the access control: a client can read only their own stage and cannot change it; only admins can read every client and change stages. The admin page is not linked from the site and is marked noindex.

## Prices (Supabase, private)

Visitors cannot see the rate card: it is not in any file the website sends to a browser.

- **Where:** Supabase project `frankspace`, Table Editor:
  - `rate_items`: one row per work item. Blank means "not set".
    - HDB columns: `price` (fixed price, Basic price, or per-unit rate; `unit` says ft run or sq ft), `price_premium` (Premium; blank = `price` x `premium_factor`), `labour` (flooring and tiling only, per sq ft), `options` (zip blinds, per sq ft), `decking_rate` (balcony decking, per sq ft).
    - Condo columns: the same names ending `_condo`. Blank = the condo uses the HDB figure.
    - Flooring and tiling (living, bedrooms, kitchen, balcony, bathroom walls and floor): `price` = Basic material per sq ft, `price_premium` = Premium material per sq ft, `labour` = installation per sq ft.
    - Zip blinds: `options` = `{"Manual": rate, "Motorised": rate}` per sq ft of opening. Invisible grilles: `price` per ft run of railing.
    - An item whose rate is blank shows "At site visit" and is left out of the total, so nothing is ever priced from a guess.
    - `confirmed` and `notes` show which rates are real.
  - `rate_settings`: `wastage_pct` (extra flooring material, 0.10 = 10%), `hack_psf` (hacking, debris disposal and new screed per sq ft of floor or tiled area for "To hack and replace", the usual way Singapore contractors quote it; blank = at site visit), labour factors for each works scope, and `premium_factor`.
- **How quantities are worked out** (shown to the client in the planner):
  - Flooring: the room's floor size in sq ft. Material is bought for that area plus `wastage_pct`; labour is charged on the area itself.
  - Bathroom tiling: floor plus full-height walls, walls estimated as 4 x square root of the floor x 2.4 m (`SIZING.bathroom` in `rates.js`).
  - Balcony: the client enters the railing length and opening height. Without a railing length it is estimated from the floor size as a 1.5 m deep balcony with railing on the long side and both ends (`SIZING.balcony`). Grilles = railing length in ft; zip blinds = railing length x height in sq ft.
- **How it works:** the planner sends the items a client is looking at to the Supabase function `price` (code in `supabase/functions/price/`). It reads the private tables and sends back prices for those items only. Changes in the tables show up within about a minute.
- **Adding a new work item:** add it to `CATALOGUE` in `rates.js` (name, scope, kind) and add a row with the same category and id to `rate_items`.
- **Limits:** a visitor still sees the price of each item they choose, and someone determined could ask the price function about every item one by one. What they cannot do is open your whole rate card in one go.

## Security

- **Database**: every table has row-level security. Clients can read only their own rows; only admins (listed in `public.admins`) can read other clients or change stages, milestones, documents and confirmed quotes. The rate card has no public access; prices come from the `price` function.
- **Submitted quotes** are locked in the database, not just on the page: once submitted (after a two-minute grace for the final save) a client cannot change their saved quote until an admin presses **Reopen planner**. Clients can change only their own name and phone in their profile.
- **Floor plan reader**: signed-in clients only, at most 3 reads a day per client (admins unlimited) and 500 a day for the whole site (`log_floorplan_read`), so nobody can run up the Gemini bill. The reader first checks the file is a floor plan of a home (a hand-drawn or Paint sketch counts); photos, screenshots, text and anything Google's safety filters block are refused, and the picture is not kept. The plan picture is saved with the quote only after the reader accepts it.
- **Browser headers** (`vercel.json`): a Content-Security-Policy that allows scripts only from this site (no inline scripts), plus no framing, no MIME sniffing, HSTS, and no caching or search indexing of the admin page.
- **Secrets** live only in Vercel and Supabase settings: `GEMINI_API_KEY`, the Supabase service role key, Gmail and Resend keys. Never commit them; this repository is public.
