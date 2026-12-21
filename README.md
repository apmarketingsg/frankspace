# Frank Space

Landing page for Frank Space, an interior design firm.
Tagline: **Just being Frank, from start to finish.**

The page walks a visitor through the six stages of a renovation and shows which of the three promises (budget protection, predictable timeline, better planning) each stage protects.

## Structure

- `index.html`: the page (hero, three promises, six-stage journey, overview graphics, contact form)
- `styles.css`: styling, palette taken from the brand graphics (navy, coral, mustard)
- `script.js`: mobile menu, stage tracker, scroll reveals, form validation
- `assets/`: the journey map and three-approaches graphics

## Run locally

It is a static site with no build step. Open `index.html` in a browser, or serve the folder:

```bash
python3 -m http.server 8000
```

## Before going live

- **Contact form:** it is not connected yet. Set the form's `action` in `index.html` to a form service endpoint (for example Formspree or Netlify Forms) or your own backend.
- **Contact details:** add phone, WhatsApp, email, address and business registration details to the footer.
- **Content check:** confirm the stage descriptions match how Frank Space actually works, especially permits, payment milestones and warranty terms.
