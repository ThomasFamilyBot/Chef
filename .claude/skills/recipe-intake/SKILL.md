---
name: recipe-intake
description: Convert a recipe from any source (URL, Google Doc, photo/PDF/HEIC, pasted text, legacy doc) into the family recipe format in recipes/<slug>.md, then validate, build, commit and push. Use whenever someone asks to add, import, convert, translate, or retrofit a recipe.
---

# Recipe intake

## 0. Pull first

`git pull --rebase origin main` before anything else; other sessions may have changed the rules, the canonical table or the recipes.

## 1. Get the source

- **URL**: fetch the page. If it is paywalled or blocked (NYT Cooking often is), ask the person to paste the text or send a screenshot.
  **URL rule:** the recipe `title` is the recipe's name as the page gives it (not the site name, not a title of your own), and `reference.url` is exactly the URL that was submitted. The site hyperlinks the title and the Reference line to that URL automatically. Don't ask whether to hyperlink a URL submission; do ask only if the page title is unusable (a generic page name, or the person gave their own name for it).
- **Google Doc / Drive file**: read it with the Google Drive tools. Read the whole thing, including tables.
- **Image / PDF / HEIC**: read it visually. If a quantity or word is illegible, ask rather than guess.
- **Video** (Instagram reel, TikTok, YouTube short): a video recipe is spread over three places, and a good one needs all three.
  1. *The caption.* Fetch the page like any URL (drop tracking parameters such as `?igsh=` or `?avpt=`). Sometimes the whole recipe is there; often it is only the title.
  2. *What is shown.* If `video.frames_command` in `data/site.yaml` is set and you are on that computer, run it with the link. It saves contact sheets of still frames; read them for the on-screen ingredient labels, the order of steps, oven displays and pan sizes.
  3. *What is said.* If `video.transcribe_command` is set, run it with the link. It saves a transcript made on the computer. Expect a few misheard words (brand names, "steaming" heard as something else); the frames usually settle them.
  - Never sign in, use anyone's cookies, or create an account to reach a video. If the page needs a login, or the commands are not set up, ask the person to tell you what is said, or to send screenshots with captions turned on.
  - Videos rarely give amounts. Write the method from what is said and shown, mark every quantity, time and yield you had to supply as `(est.)`, and add a Note saying the recipe was built from a video and which details are the cook's own.
  - `reference.text` is the cook and the platform ("Sam Rivera (Instagram reel)"); `reference.url` is the link without tracking parameters. Say so if the video is a paid partnership.
- **Legacy family doc**: it is already close to the format. Preserve the family's own wording, notes and jokes. Do not "improve" the cooking.

## 2. Ask the uploader (one short message, all questions at once)

Only ask what the source does not answer:

1. **Reference**: "What should the Reference line say?" For a URL, default to the site or author name (e.g. "Food52", "Serious Eats, Kenji López-Alt") and only ask if the person seems to want something else. Otherwise suggest "Cookbook title p. N" or "Hand-written from <friend>".
2. **Hyperlink**: for a URL submission it is always the submitted URL; no question. For cookbooks and hand-written recipes, none unless they give one.
3. **Serves / servings** if the source doesn't say.
4. **Times** if missing and not inferable from the directions. It is fine to estimate from the directions and say so.

If the person already answered these in their request, don't ask again. If they say "just do it", use the defaults and note them in the commit message.

## 3. Units (house rules)

Abbreviations, exactly these: `g`, `tsp`, `TBLS`, `cup`, `oz`, `fl oz`, `lb`. Also plain counts (`2 Eggs`, `3 cloves Garlic`).

- `oz` alone means **weight**. Liquid volumes are `fl oz`. Never write a bare `oz` for a liquid.
- Keep cups. Keep tsp / TBLS. Weight policy: things you buy by weight (meat, produce, cheese) stay in `oz` / `lb` because that's how US labels read; use `g` (or `kg` above 1000 g) wherever precision matters: baking, brines, cures, dough, salt by percentage. When a recipe gives a large volume of water for a brine, add the weight in parentheses and say it's weight: `2 gallons (32 cups; 7.57 kg / 16.7 lb by weight)`.
- Roll up to the next major unit when a count is large: `4 tsp` → `1 TBLS + 1 tsp`; `4 TBLS` → `1/4 cup`; `16 oz` → `1 lb`; `24 oz` → `1 1/2 lb`. Don't roll up below the threshold (`2 TBLS` stays `2 TBLS`).
- Metric sources: convert ml to tsp/TBLS/cup/fl oz, grams of meat/produce to oz or lb (round to a sensible 1/4 oz or 1/4 lb). Keep grams for baking ingredients that were given in grams.
- Proteins are by **weight** (oz/lb), raw, boneless/skinless unless the recipe says otherwise.
- A recipe must be internally consistent: don't mix `g` and `oz` for the same kind of ingredient within one recipe.
- Fractions are written as plain `1/2`, `1/4`, `3/4`, `1/3`, `2/3`, `1 1/2`. No unicode fraction glyphs and no markup: the site, the shopping list and the Google Doc export set them small (raised numerator, lowered denominator) automatically, so a fraction never reads as a whole number (`frac_text` in `scripts/chef_lib.py`, `fracHTML` in `site/static/units.js`).
- If a unit is unclear or a new abbreviation seems needed, ask.

## 4. Ingredient table

Columns: Measure | Ingredient | Prep | Mise Grouping. Keep it to one printed page: merge trivial lines, keep cells short. Order ingredients in the order they are used, or grouped by component when the recipe has sub-recipes (sauce, rub, dough).

**Short cells (rule of 2026-12-11, "Ingredient table layout" in CLAUDE.md).** Column widths are fitted automatically per recipe; short cells are what make that work.

- `measure` is the amount to measure out: the total when divided, parts joined with `+` (`1 tsp + to taste`, `1 cup + 2 TBLS`), at most a short count or size in parentheses. No alternatives, other brands' amounts or history.
- `item` is the **shopping name**: Title Case, no prep words, no quantity words. `Yellow Onion` not `chopped yellow onion`. Match names already used in other recipes (grep `recipes/` for the word first) so the shopping list merges them.
- `prep` is what the cook does to it before it goes in the bowl, or which kind to pick, as a short phrase: `Peeled & minced`, `Removed from casing`, `Rice miso (not barley)`. Divided: `Divided: 2 TBLS, 1 TBLS`, parts in bowl order. Aim for 40 characters; the validator warns past 60.
- **Why, substitutions, alternatives, sourcing, label checks, what the original says, Doc history: a bullet in the recipe's `**Notes**`** at the end of the directions (`- Tamari: regular soy sauce has wheat.`), not in the table. Move the words; never drop them. A legacy family doc's wording moves as written.
- `group` is the mise grouping and is **always filled in**. See "Mise groups" below: it has its own rule and its own check.
- `qty`/`unit` must reflect the measure so shopping lists add correctly. Count-type things (`1 Baguette`, `3 heads Bibb Lettuce`) use `each` or a descriptive counter.
- **Shopping list, one row per item** (rule of 2026-12-06, details in CLAUDE.md): the list adds up every line with the same `item`, converting units with the canonical `portions`. So use the library's existing spelling of the item, prefer the unit other recipes already use for it, and when a line uses a unit the item has no gram weight for (a new counter like `sprig` or `bunch`), add that portion to its canonical row with a source. `validate.py` warns when a line cannot be converted.
- `section`: set it when the keyword fallback in `data/store_sections.yaml` would get it wrong. Valid sections are listed in that file.
- `shop: false` for Water, and for "for serving" extras the family said not to shop.

### Mise groups: one bowl, one moment

A mise group is a bowl on the counter. **Everything in a bowl goes into the pot, pan, mixer or dish at the same moment.** The cook sets the bowls out before starting and tips each one in whole, so a bowl that holds two moments makes them add something too early.

**The test.** At the point the directions first call for anything in the bowl, could the cook tip in the whole bowl without changing the recipe? If not, split it.

**Anything that happens between two additions splits the bowl:** heat, time, or a change the directions wait for ("bring to a simmer", "cook until soft", "until the sugar dissolves", "until nearly evaporated", "whisk until emulsified", "off the heat"), or simply "then". Where it comes up most:

- The fat that heats in the pan before anything else goes in: its own bowl.
- Aromatics added in stages: onion, then garlic, then tomato paste are three bowls.
- The liquid that deglazes (wine) and the liquid that follows it (stock) are two bowls. Stock and the gelatin bloomed in it are one.
- Butter, flour and milk for a roux or béchamel: three bowls. Cheese or seasoning stirred in at the end: another.
- Wet and dry for a batter. Each station of a dredge (flour, egg, crumbs).
- Oil streamed into a dressing or marinade after the rest is whisked.
- Sugar for a caramel, and the cream or liquid that stops it.
- Yolks that get tempered. A slurry. A finishing herb, cheese or acid.
- Meat and a rub that is mixed first: the rub is a bowl, the meat is a bowl. Salt and pepper put straight on the meat go with the meat.

**What can share a bowl:** things mixed together before they are cooked (a rub, a marinade, a brine, the dry ingredients, a sauce whisked in one go); things the directions add in one breath with nothing in between ("add the tomatoes, sugar and salt"); salt and pepper with the food they season at that moment; and things set out together at the table, which share one `Serve` bowl.

**Writing them:**

- Numbered **1..N consecutively in order of first use, no gaps.** A bowl of one ingredient is normal. A step that adds nothing new (baking, resting) gets no bowl.
- Name the bowl for the moment or for what is in it: `5 -> Deglaze`, `6 -> Stock`, `7 -> Herbs`. Never name it for a whole step that has several additions (`3 -> Braise`, `2 -> Sauce`); that is how wrong bowls get made.
- An ingredient used at two moments is listed once with both: `2 -> Onion (then 6 -> Finish)`, and `prep` says how it is divided.
- Keep the table in bowl order. Inside each bowl, list the ingredients in kitchen order (next section).
- `scripts/renumber_groups.py` fixes numbering; the validator rejects gaps and dangling references. Neither can tell whether a bowl is right. That is the check below.

**Check every recipe before saving it** (new recipes, Google Doc syncs, event versions, and any edit that changes the order of the directions):

1. Read the directions from the top. At every "add", "stir in", "pour in", "whisk in", "sprinkle", "return", list what goes in at that moment.
2. Each of those lists is exactly one bowl: nothing in the bowl is missing from the list, and nothing on the list sits in another bowl.
3. If a direction would have to say "everything from `N -> ...` except" or "the rest of", the bowl is wrong. Split it; don't write around it.

Why: the short ribs for Thanksgiving 2026 had wine, stock, gelatin, thyme and bay in one `3 -> Braise` bowl, though the wine goes in alone and comes to a simmer first. Until then bowls had been grouped by step. All 168 recipes were regrouped on 2026-11-25.

### Kitchen order inside a bowl

Inside each bowl, ingredients that live in the same place in the kitchen are listed together, in the spot order of `data/kitchen_storage.yaml` (counter produce, spices & dried herbs, pantry, baking, oils & vinegars, fridge produce, fridge meat, fridge dairy, fridge jars, freezer, bread, nuts, bar, water). Several dried spices in one bowl sit next to each other, so the cook goes to the spice drawer once per bowl. The site shows no spot names or subheadings; only the order changes. Bowls themselves never move, and ingredients in the same spot keep the recipe's order.

- Don't sort by hand: after writing the table, run `python3 scripts/sort_storage.py --write <slug>`. `validate.py` rejects a recipe that is out of order.
- If an item lands in the wrong spot, add a keyword to `data/kitchen_storage.yaml` (good for every recipe), or set `storage: <spot name>` on that one ingredient line.

Why: on 2026-12-05 the household asked for this so that gathering one bowl means standing in one place per kitchen spot. The whole library was re-sorted that day.

## 5. Directions

Markdown. Bold step headings as paragraphs, **named, not numbered** (`**Sweat the onion**`, `**Make the sauce**`; multi-day recipes can use `**Day 1**` above them) and bullets inside each step. The bowl numbers live in the ingredient table; directions refer to bowls by their full label at the moment the bowl goes in ("Add the wine from `5 -> Deglaze`", "Combine everything from `1 -> Ginger Scallion Sauce`"), so the two never drift apart. Keep temperatures, times and doneness cues.

**Temperatures for techniques.** The family cooks with infrared and probe thermometers, so vague heat words get a number on first use: "over medium-high heat (pan surface 375-425°F)", "sweat (200-250°F, no color)", "a bare simmer (180-190°F)", "fry at 325°F", "braise at 300°F until 200°F internal". Use `data/techniques.yaml` for the house targets; the site and the Google Doc also append a "Technique temperatures" box automatically for any glossary term that appears. When you can fetch a reputable technique page (Serious Eats, ThermoWorks, King Arthur, AmazingRibs, USDA FSIS), link it in the direction text; if you can't fetch, don't invent a URL.

**Burner settings and liquids are two different things; say both, separately.** Rule of 2026-12-10.
- Name the burner setting at the start of every step where it changes, and say when it stays the same across steps ("keep the burner on medium-high"). Never leave the cook to infer it from a word like "simmer".
- "Simmer" and "boil" describe the liquid, not the burner. When a source says "bring to a simmer over medium-high heat", write it so the burner setting and what the pot should do are separate: "set the burner to medium-high; the water will bubble hard within a minute".
- A pan-surface temperature belongs only to a dry pan (searing, toasting, browning). While there is liquid in the pan it sits at its boiling point whatever the burner does, so give a liquid temperature (simmer 185-205°F) or a visual or sound cue instead. `validate.py` warns when "pan surface" and simmer or boil share a line.
- For each stage, give the cue that says it's working (what it looks and sounds like) and what to do if it isn't.

Why: the mushroom bourguignon said "bring the water and oil to a simmer over medium-high heat (pan surface 375-425°F)". The cook read "simmer", kept the pot at a gentle simmer, and the mushrooms took far too long to release their liquid.

## 6. Times

`prep`, `cook`, `rest`, `total` in whole minutes. `rest` covers brining, marinating, resting, cooling. `total` is wall-clock from start to serving (not the sum, when steps overlap or span days). Use `null` for unknown, never 0 as a placeholder.

## 7. Write the file, then nutrition, then the Google Doc (all three, every time)

```bash
python3 scripts/validate.py recipes/<slug>.md
```

**Nutrition (whole recipe), before committing.** Follow the `nutrition` skill:

```bash
python3 scripts/nutrition.py --check <slug>          # lists foods not in the canonical table
bash scripts/usda_fetch.sh                            # once per session; local USDA copy
python3 scripts/usda_lookup.py search "..."           # find the record, then `row ...` to append it
python3 scripts/nutrition.py --write <slug>
python3 scripts/nutrition_check.py
```

If a food is ambiguous in a way that materially changes the numbers (bone-in vs boneless, raw vs cooked, a branded item with no USDA record, how much of a brine or frying oil is consumed), do not guess: present the person 2-3 options with the source for each (USDA record names and ids, manufacturer label) and the resulting calories, ask which to use, then add the chosen row to `data/canonical_ingredients.csv` with its source so the question is never asked again. Small assumptions: proceed, state them in the line note.

**Google Doc, always** (skip only when `google.docs_folder` in `data/site.yaml` is empty and the household has said it doesn't want Google Docs). Follow the `drive-export` skill (render HTML, create the doc in the right folder, write `drive_doc_id` back). The build regenerates `docs/DOC_MAP.md` from it.

```bash
python3 scripts/build.py
git add -A && git commit -m "Add <Title>" && git push -u origin main
```

**Wait for the deploy before handing over the site link.** GitHub Pages publishes a minute or two after the push; a link sent earlier 404s. Run:

```bash
gh run list --limit 1          # until status is "completed success"
```

(or `gh run watch` if available). If it fails, read the log with `gh run view <id> --log-failed` and fix before reporting. If `gh` is not available in this session, poll the site instead: fetch `<site_url>recipes.json` every 30 seconds until its `built` time is later than your push (up to five minutes); if it never changes, say so and point the person to the repo's Actions tab on GitHub.

Then tell the person, leading with the site link (house rule: always give it after a successful add, and only once the deploy is done and the page returns HTTP 200: `curl -s -o /dev/null -w "%{http_code}" <link>`): `<site_url>r/<slug>.html` (`site_url` is in `data/site.yaml`), then the Google Doc link, the whole-recipe calories / protein / fat, and any assumptions or estimates in the nutrition lines.

## 8. If the person later edits the Google Doc

They will say "doc updated, update the app" with the doc link. Follow the `drive-sync` skill.

## Example front matter

See `recipes/shakshuka.md` for the reference example.

## Canonical item names (use these spellings so shopping lists merge)

Kosher Salt · Black Pepper · Black Peppercorns · Flaky Sea Salt · Olive Oil · Extra-Virgin Olive Oil · Neutral Oil (prep: grapeseed, canola, vegetable) · Unsalted Butter · Eggs · Egg Yolks · Whole Milk · Heavy Cream · Granulated Sugar · Brown Sugar · All-Purpose Flour · Garlic · Yellow Onion · Red Onion · Shallot · Scallions · Ginger · Lemon · Lime · Parmesan · Pecorino Romano · Crushed Tomatoes · Tomato Paste · Chicken Stock · Beef Stock · Dry White Wine · Dry Red Wine · Soy Sauce · Rice Vinegar · Red Wine Vinegar · Balsamic Vinegar · Dijon Mustard · Bay Leaves · Fresh Thyme · Fresh Rosemary · Fresh Sage · Flat-Leaf Parsley · Cilantro · Basil · Jalapeño · Red Pepper Flakes · Smoked Paprika · Ground Cumin · Cayenne · Chili Powder · Garlic Powder · Onion Powder · Dried Oregano

Put the size/variety in the name only when it matters for shopping: `Crushed Tomatoes, 28 oz can`, `Chicken Thighs, boneless skinless`, `Pork Butt, bone-in`.
