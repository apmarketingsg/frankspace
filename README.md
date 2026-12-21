# Frank Space

Landing page for Frank Space, an interior design firm.
Tagline: **Just being Frank, from start to finish.**

The page walks a visitor through the six stages of a renovation and shows which of the three promises (budget protection, predictable timeline, better planning) each stage protects.

## Structure

- `index.html`: the page (hero, three promises, six-stage journey, overview graphics, contact section)
- `styles.css`: styling, palette taken from the brand graphics (navy, coral, mustard)
- `script.js`: mobile menu, stage tracker, scroll reveals
- `assets/`: the journey map and three-approaches graphics

## Run locally

It is a static site with no build step. Open `index.html` in a browser, or serve the folder:

```bash
python3 -m http.server 8000
```

## Before going live

- **Contact details:** in `index.html`, replace `[PHONE]` and `[EMAIL]` in the contact section. Each appears twice: once in the link (`tel:` / `mailto:`) and once as visible text. Write the phone link without spaces, for example `tel:+6561234567`.
- **Contact details:** add phone, WhatsApp, email, address and business registration details to the footer.
- **Content check:** confirm the stage descriptions match how Frank Space actually works, especially permits, payment milestones and warranty terms.
