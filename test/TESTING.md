# Testing the floor plan reader

Use `sample-floorplan.png` in this folder. Every room has its size printed, so Gemini should read them all with high confidence.

## Expected result

| Room on plan    | Expected type     | Size (mm)   | Expected sqm |
|-----------------|-------------------|-------------|--------------|
| Living / Dining | Living & dining   | 6000 x 5000 | 30.0 |
| Kitchen         | Kitchen           | 4000 x 3000 | 12.0 |
| Yard            | Service yard      | 2000 x 2500 | 5.0  |
| Bath 1          | Bathroom          | 2000 x 2500 | 5.0  |
| Master Bedroom  | Master bedroom    | 4000 x 4000 | 16.0 |
| M. Bath         | Master bathroom   | 2000 x 2000 | 4.0  |
| HS              | Household shelter | 2000 x 2000 | 4.0  |
| Bedroom 2       | Bedroom           | 4000 x 3500 | 14.0 |
| **Total**       |                   |             | **90.0** |

## Checklist after deploying

1. Open `https://<your-project>.vercel.app/planner.html`.
2. Choose HDB, then BTO, then any finish.
3. Upload `sample-floorplan.png` and press **Read my floor plan**.
4. Pass: 8 spaces found, types and sizes match the table, total 90.0 sqm.
5. Then try one of your own real client floor plans (a photo and a PDF), since those are messier than this sample.

## If it fails

| What you see | Likely cause |
|---|---|
| "Automatic reading is not available right now" | The function is not deployed. Check the `api` folder is in the deployed project. |
| "Sorry, we could not read this plan (Floor plan reading is not configured)" | `GEMINI_API_KEY` is missing, or you did not redeploy after adding it. |
| "Sorry, we could not read this plan (The plan reader is unavailable)" | Gemini rejected the call. Open the deployment's **Logs** in Vercel: a 400 or 404 usually means the model name is wrong (set `GEMINI_MODEL`); a 403 means the key is invalid or restricted; a 429 means quota is used up. |
