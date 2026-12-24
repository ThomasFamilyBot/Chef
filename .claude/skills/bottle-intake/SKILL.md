---
name: bottle-intake
description: Look up a bottle (spirit, vermouth, liqueur, bitters, cocktail garnish) from a photo or a name, score its flavor from a reputable review, and add it to the bottle list and My bar. Also for "we ran out of...", "what can I make with this bottle", and for giving a drink variations or adding a named variation such as a Boulevardier. Use whenever someone sends a photo of a bottle or talks about what is in the bar.
---

# Bottles, My bar and drink variations

The Variations page swaps bottles in a drink; the Drinks page shows My bar. Both read `data/bottles.yaml` (every bottle) and `data/variations.yaml` (which drinks can vary, and how). Change bottles with `scripts/bottle.py`, never by hand.

## A bottle from a photo or a name

1. **Read the label.** Producer, exact expression, age, proof or abv, and any batch or single-barrel mark. Expressions of one brand taste different (Rittenhouse Rye, Wild Turkey 101 Rye), so the exact one matters. If the label can't be read or two expressions fit, ask one short question with your best guess in it. Several bottles in one photo: list what you read, then do them all.
2. **Is it there already?** `python3 scripts/bottle.py list --type <type>`. If so, `python3 scripts/bottle.py have "<name>"` and go to step 6.
3. **Look it up, in the order of `data/bottle_sources.yaml`,** skipping sources that don't cover its type. Open the page itself; a search result is not a page. **Stop at the first detailed evaluation of that exact bottling.** Don't merge sources.
   - Detailed evaluation: someone at the source describes how it tastes, in enough words to score at least two flavors, or the source gives its own scores.
   - Not one: the producer's tasting notes repeated by a store, a bare rating, crowd reviews, ads, a different expression.
   - A site refuses the shell: try WebFetch, then Claude in Chrome if it is available. Say which sites could not be checked; don't count them as "not found".
4. **Nothing on the list has it?** Look for a review that meets the rule at the top of `bottle_sources.yaml`. Find the page where the site says brands can't pay for reviews; if there isn't one, don't use the site, even once. Use it for this bottle, say so, and ask before adding the site to the list. If there is none, estimate from the style and the producer's notes, with `--by estimate`; the site labels it as an estimate.
5. **Score it, 1 (low) to 5 (high),** only for the flavors the review supports. The flavors a type needs are the sliders of the drinks that use it (`axes` in `variations.yaml`). Compare with two or three bottles of the same type (`bottle.py list --type`) so a 4 means the same thing for each. The source's own scores are used as they are.
   ```
   python3 scripts/bottle.py add --name "<brand and expression>" --type gin --scores botanical=5,citrus=4 \
     --by source|chefbot|estimate --source "<site>" --url <page> [--notes "47% abv"] [--bar]
   ```
   `--bar` when they own it, which a photo of their own bottle means. Not for a bottle in a shop or a "should I buy this".
   Notes are your own few words. Never paste a review.
6. **Validate, build, commit, push,** as for a recipe.
7. **Answer** with the bottle, its scores in words, the source with its link, and what it can make: the link `<site_url>variations.html#d=<drink>&l=<slot id>.<bottle id>` opens a drink with that bottle locked. Give site links only once the deploy is live.

The site is public. Never publish the photo by default. If they want a photo on the bottle's item card, follow "item photos" in `CLAUDE.md` (no faces, addresses or receipts).

"We ran out of Campari": `python3 scripts/bottle.py out "Campari"`. It stays available on the Variations page.

If `data/bottle_sources.yaml` doesn't exist, ask the household which shops or reviewers they trust, in order, and create it (`sources:` with `name`, `url`, `covers`, `why`). `docs/DRINKS.md` has the file formats.

## Variations

- **Not every drink gets them.** Add a drink to `variations.yaml` only when the household asks.
- **The base is the library recipe,** unless they say otherwise. The page takes its amounts and method; a slot changes only the bottle. A drink with no recipe yet goes through `recipe-intake` first.
- **Slots:** one per bottle worth swapping; `item` is the ingredient's name in the recipe, `base` is the bottle that shows first. **Axes:** three or four flavors that really move in that drink. Every bottle of the slot's types needs at least one score on those axes. `validate.py` checks all of this.
- **A named variation** (a Boulevardier from a Negroni) changes more than the bottle, so it is a recipe of its own: add it with `recipe-intake`, then list its slug under `named:` for the base drink. Add one only when they have found one they love.
