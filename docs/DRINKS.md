# Drinks, variations and My bar

The **Drinks** page lists every recipe with `course: drink`. The other two parts are optional: they appear when `data/variations.yaml` and `data/bottles.yaml` exist. The procedure for adding bottles is `.claude/skills/bottle-intake/SKILL.md`.

## data/variations.yaml

```yaml
- recipe: negroni              # library recipe; its amounts and method are used
  axes:                        # the flavor sliders
  - {key: bitter, name: Bitter, low: Soft, high: Assertive}
  slots:                       # the bottles that can be swapped
  - {id: gin, name: Gin, item: Gin, base: beefeater, types: [gin], weight: 1}
  named:                       # recipes that change more than the bottle
  - {slug: snowy-negroni, note: "Clear and gentler"}
```

`item` is the ingredient's name in the recipe. `base` is the bottle shown first. `weight` is how much the slot counts toward the drink's flavor. `step` changes one direction when another bottle than the base is chosen (an olive isn't squeezed over the glass). `garnish: true` is never counted as missing from My bar. `pick: true` offers a choice of type (gin or vodka), and `base_for` names the first bottle for the other types.

## data/bottles.yaml

```yaml
bottles:
- name: Campari
  type: aperitivo
  scores: {bitter: 5, sweet: 4}   # 1 to 5: spicy, rich, sweet, bitter, botanical, citrus, savory, funky, style
  scored_by: source               # source | chefbot (from its review) | estimate
  source: {name: Shop, url: https://...}
  my_bar: true
```

Change it with `scripts/bottle.py` (`list`, `add`, `have`, `out`).

## How many to make

Drink recipes and the Variations page scale the amounts on the page (`Units.scaleText`). **Lock** stops accidental changes until it is unlocked, and saves the drink on the Ask page. A recipe goes on the shopping list as the recipe times that number. A variation goes on as its own rows, by the bottle, with the amount it needs ("1 bottle (8 fl oz)", counting 750 ml bottles). Adding it again replaces its rows, and two drinks that share a bottle share the row. Bottles in My bar are not added.

The directions scale by the recipe's `scaling:` line, which every drink needs (`validate.py` warns):

- `scaling: {round: 2}`: stirred, shaken or blended a couple at a time. The number is how many times the recipe fits in one go. The page says how many rounds to make and what goes in each. The steps stay as written.
- `scaling: {amounts: [1/2 cup bourbon, 1 cup water]}`: made as one batch. These phrases, exactly as they stand in the directions, are scaled; everything else stays (times, container sizes, the amount per glass). `amounts: []` when the directions give none.

## Saved drinks

Locking a drink copies it (amounts, bottles, directions) to **Saved drinks** on the Ask page, where it stays until someone removes it. It is a copy, so a later change to the recipe doesn't alter it. Unlocking leaves the saved copy; locking again updates it, except that other bottles make a second one. The copies live on the phone and, when `lists_api` is set, in a row named "Saved drinks" of the shared shopping-list sheet, so every phone shows the same ones. A sheet cell holds about 20 drinks; after that the page asks to remove one. Code: `saveDrink`, `syncSaved` and `savedDrinks` in `site/static/app.js`.

## How the bottles are matched

The page opens on the recipe's own bottles. When someone moves a slider or chooses a bottle, `site/static/drinks.js` tries every combination of the bottles that are left and keeps the one whose weighted flavor is closest to the sliders. A slider that was moved counts three times as much as one left at Balanced. A locked bottle never changes; the others make up for it. The address holds the whole build, so a copied link opens the same bottles.
