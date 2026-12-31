# Farm Dashboard

One place for the farm, opening on a Home screen that sums up every tab:

- **Work progress:** planting and harvest by crop and field, from John Deere Operations Center or entered by hand,
  plus tillage and up to four spray passes per field. Sorts by farmer, who comes from the John Deere client or is set by hand.
  **Rename fields** gives a field its farm name everywhere and keeps the legal description as a detail; entering a name that's taken combines the two fields, including two John Deere fields (as the same ground, or as two pieces whose acres and bushels add up). John Deere updates and later soil reports still find a renamed field.
- **Irrigation:** water applied, dates and fertigation for each pivot, with inches and N totals for the season.
- **Bins:** drawn maps of the home yard and Bergen Binsite; tap a bin or pick it from the list. Other storage covers bags, piles, sheds and elevators. What's in each bin, room left, and a log of grain in and out. Measure by bushels or grain depth.
- **Service:** vehicles, tractors, harvest, planting, tillage and miscellaneous equipment, with a log of the work done on each piece, with date, hours or miles, cost and who did it.
- **Insurance:** guarantee, the yield that triggers a payment, an estimated payment, and due dates.
  Also keeps documents (PDFs and photos, up to 25 MB each) in the database, for devices that are signed in to sync.
  Estimates only: RP pays on the higher of projected and harvest price (capped at twice projected), RP-HPE and YP on projected.
- **Weather:** National Weather Service forecast and alerts over a moving sky that matches the weather (still if the device asks for less motion), with daily rain and growing degree units from RCC ACIS (PRISM). U.S. only.
- **History:** past yields by crop, field and year from John Deere, a CSV (`field, year, crop, acres, yield`), or by hand; soil tests by field and date with a year-to-year trend for each nutrient, plus the lab's PDFs for devices signed in to sync; and yearly rainfall and corn GDUs for the last 30 years, with where each year stood on any day of the season (RCC ACIS).
  **Load results** adds many soil tests at once, with their PDFs, from a JSON file (format in `public/history.js`).
- **Fertilizer:** variable rates for three to five zones in a field. Make dry blends (lb/ac) and liquid blends (gal/ac) from the fertilizers on the Inputs page, and use several on a field.
  One blend can fill whatever nitrogen a zone still needs after soil nitrate, credits and the other blends; the rest follow yield goals or stay flat, and any rate can be typed over. Soil nitrate comes from this crop's soil tests, and zones can be made from the yield map that's loaded. It totals tons, gallons and cost to order.
  **Load plans** brings in plans from the Fertilizer calculator (format in `public/fertilizer.js`).
- **Field profit:** the profit map and Inputs pages described below. Inputs has corn, soybeans, wheat and canola, then **Other**, which opens to eight crops you can name, plus the costs used for any crop that isn't listed. Each crop's products per acre fold up into fertilizer, seed, herbicides and other, and so does the product price list. **Try a yield** on the map shows profit at any average yield you type, without changing the field's own data. **Fields** gives each field a crop for the year and fills in that crop's Inputs, which can then be changed for that field only; anything not changed keeps following Inputs. **Total costs** adds up every field by product, other cost and field. Both can be narrowed to one farmer. Fertilizer and herbicides on a field can be split into passes, with the actual nutrients added up from each product's analysis, and herbicides priced by the gallon are entered in ounces per acre. Chemicals in the price list have a type and crops, and can be sorted by either.

## Sync between devices

Entries are saved in the browser. To keep several devices matched, set two environment variables on the server:

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | A Postgres connection string, for example from a free Neon project |
| `FARM_PASSCODE` | At least 8 characters. Anyone who has it can see and change the farm's data; changing it signs every device out. |

Then sign in on Home with the passcode, starting with the device that has your numbers. Each device keeps working offline and
merges its changes when it reconnects (`public/sync.js`). The server keeps each day's starting copy for 30 days in the
`farm_daily` table. Loaded yield maps and the John Deere sign-in stay on each device.

Without those variables, **Home > Save backup / Restore backup** moves them, with Inputs, to another device.
Numbers entered by hand are kept when John Deere data is updated.

## Bins in the Grain contracts app

With syncing on, set `BINS_KEY` (at least 20 random characters) to let the Grain contracts app in Claude take loads out of bins.
Then add `https://<your address>/mcp` in Claude as a custom connector named **Farm bins**, with that key as its API key. The key can only
list bins and record loads. Each load is stored in the bin's log under the load's own id, so changing its bin, or deleting it, puts the bushels back.

The dashboard tabs are in `public/farm.js` and `public/farm.css`, the profit map is in `public/index.html`, and `server.js`
talks to John Deere and the weather services.

## Field profit map

Turns yield data into per-field profit maps. You enter your crop price and input costs; the app grids each field
(60 ft cells by default) and colors every spot from money-losing (red) to most profitable (green), with a zone table,
an acres-by-profit histogram, and CSV/GeoJSON export.

- **Yield:** Ops Center shapefile exports (.zip), GeoJSON, or CSV with lat/lon. The `VRYIELDVOL` (dry yield, bu/ac)
  column is picked automatically; any column can be chosen.
- **Spot-by-spot costs:** load seeding or as-applied files as "rate layers", link each to a cost line (Seed,
  Fertilizer, ...) and give a price per unit (e.g. $3.60 per 1,000 seeds, $0.62 per lb N). Every other cost stays a flat $/ac.
- **John Deere Operations Center:** when run with `server.js`, a "Connect John Deere" button signs you in with your
  Deere account (OAuth), lists organizations, fields and each season's harvest/seeding/application operations, and
  pulls the shapefile for an operation straight into the map.

Prices and costs are saved in your browser. Yield map data stays in your browser and is never stored on the server.

## Run it

Requires Node.js 18 or newer.

```
npm install
node server.js            # then open http://localhost:3000
```

Without Deere credentials the app still works with file uploads.

## Connect to John Deere Operations Center

1. Sign in at https://developer.deere.com with your John Deere account and create an application.
2. In the app's settings add the redirect URI: `<BASE_URL>/auth/callback`
   (for local use `http://localhost:3000/auth/callback`).
3. Request the scopes `ag1 ag2 ag3 offline_access` (read fields, read/write ag data, stay signed in).
4. Set these environment variables wherever the server runs (never commit them):

| Variable | Value |
| --- | --- |
| `DEERE_CLIENT_ID` | Application ID from developer.deere.com |
| `DEERE_CLIENT_SECRET` | Application secret |
| `BASE_URL` | Public URL of the app, e.g. `https://field-profit.onrender.com` |
| `DEERE_API_BASE` | Defaults to `https://sandboxapi.deere.com/platform`. After Deere approves your app for production, set it to the production host shown for your app on developer.deere.com, e.g. `https://partnerapi.deere.com/platform`. |

5. Start the server, click **Connect John Deere**, sign in, and if an organization shows "Grant access in Ops Center",
   follow that link once to let the app read that organization's data.

New Deere apps start in **sandbox**, which only sees sandbox test organizations. To read your real farm data,
request production access for the app on developer.deere.com (for an app used only on your own organization this is
usually a short form).

## Host it

Any Node host works. On Render: New > Web Service > point it at this folder's repo, build command `npm run build`,
start command `node server.js`, add the environment variables above, and set `BASE_URL` to the Render URL.
Sign-in sessions are kept in memory, so after a restart you just click Connect again.

## How profit is calculated

For each grid cell: `profit/ac = avg yield × crop price − Σ costs`, where each cost is either the flat $/ac or,
when a rate layer is linked, `avg applied rate in that cell × price ÷ units`. Cells a rate layer doesn't cover fall
back to the flat $/ac. "Remove yield outliers" drops zero yields and points more than 3 standard deviations from the
field mean (end rows, turns, sensor spikes). Acres are counted from mapped cells, so they approximate harvested area.

ISOXML (TASKDATA) isn't read directly; export the operation from Ops Center as a shapefile instead, or use the
Deere connection, which downloads shapefiles automatically.
