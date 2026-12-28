# How to use Chef (for the family)

## The site

https://thomasfamilybot.github.io/Chef/

- **Recipes**: search by title, ingredient, or any word in the directions. Click a tag to filter. Each recipe page has a **Print** button (the ingredient table stays on one page) and an add-to-list button with a drop-down beside it for whose list; the drop-down says "Choose a list" until someone picks a name in that browser, then remembers the last one picked.
- **Filters** on the Recipes page: total time, course, protein, and an ingredient search box (comma-separated ingredients) that ranks recipes by how many of them they use.
- **Menus**: dinners we've cooked, with the run of show. One tap adds every library recipe on a menu to the shopping list. Recipe pages show "Pairs well with" and the menus they're on.
- **Drinks**: every drink recipe, with filters by spirit. **My bar** lists the bottles you own and what they can make.
- **Variations** (from the Drinks page, or **Try variations** on a drink's page): set the flavor you want, or choose a bottle and the others change to suit it. **Lock** keeps a bottle. **Start from a bottle** shows every drink that can use it. **Copy link** shares the exact build.
- **Making more than one**: on a drink's page or on Variations, use **−** and **+** to set how many. The amounts and directions change with it. **Lock** keeps them and saves the drink under **Saved drinks** on the Ask page, for the whole household, until you remove it. So you can plan on Wednesday and make it on Saturday. The list button adds what that many drinks need.
- **Make ahead?**: on a drink's page, asks ChefBot whether it can be mixed in advance. The answer appears on the Ask page, and the make-ahead version joins the library under the tag *make-ahead-drinks*. If nobody has asked before, the page says when the research has started and shows the answer when it is done.
- **Shopping List**: tick the recipes you're cooking (and a multiplier, e.g. ×2 for a crowd) plus any templates such as *House Staples*. Same items from different recipes are added together; the list is grouped by store section. Check items off as you shop. Checkmarks are saved on *your* phone.
- **Status light** under the list switch: green = the shared list is in sync, yellow = saving or just updated from another phone, red = the shared sheet can't be reached (the message says why); the page keeps working from the phone's copy.
- **Menus** and **Recipes** pickers collapse to get you to the list faster; the open/closed state is remembered on your phone.
- **Whose list**: the switch at the top of the shopping list picks a person's list. Each person has one list; it's shared across every phone once the Google Sheet is connected (see `docs/SHARED_LISTS.md`), so one person can plan while another shops from a different list.
- **Your own items**: press the **+** next to any section heading to add a write-in row (amount and item). In the Templates box, **Blank row in every section** adds an empty line under each store section, and **One blank row** adds a single line; empty rows print as write-in lines. Custom rows are saved on your phone and travel with the share link.
- **Item details**: an item with a small picture after its name has a photo. Tap the name to see the photo, notes such as brand and size, and which lists and recipes use it. Send Claude a photo of a product and say which item it is to add one.
- **Share a list**: press **Copy share link** and text it. Whoever opens it sees the same list and can check things off on their own phone.
- **Ask**: type a food question and press **Ask in Claude**. It opens a new Claude session with the question typed in (follow the note under the box about where to send it, if there is one, then send). ChefBot gives a quick take, asks what you're in the mood for, then researches the internet and answers with its best picks; library recipes come last, only when they compete. When you're done it asks whether to publish the answer; published answers are listed on the Ask page.
- **Launcher** (`launch.html` on the site): a phone start page with the first shopping list, the Claude project (`project_url` in `data/site.yaml`) and recipe lookup. Open it in Safari, then Share → Add to Home Screen.
- **Nutrition**: whole-recipe calories, protein and fat on every recipe page and Google Doc, with the line items and assumptions behind them, plus the canonical ingredient table.

## Making any change

See `docs/EDITING.md` for the remote session (claude.ai/code), the local terminal session, and by-hand edits on GitHub.

## Adding or changing a recipe (anyone with the Claude subscription)

Open a Claude session that has the `ThomasFamilyBot/Chef` repo attached and talk to it. Three ways to do that:

1. **Claude Code on the web** (claude.ai/code): start a session, pick the Chef repo. Paste a URL, drop in a photo/PDF, or paste text. This is the most capable path and is what the retrofit used.
2. **Claude desktop app / terminal** with the repo cloned locally and `claude` started inside it.
3. **claude.ai chat with the GitHub connector**: works for URL and text sources; the repo's `CLAUDE.md` and skills won't auto-load there, so start a Project and paste `docs/claude-project-instructions.md` into the Project instructions.

What to say:

- "Add this recipe: <url>. Reference it as 'Serious Eats' and link it."
- "Here's a photo of a cookbook page. Reference: 'Six Seasons p. 212', no link."
- "Convert this Google Doc: <link>."
- "Calculate nutrition for Chili."
- "Put Chili in Drive." (writes the Google Doc copy into the Drive folder set in `data/site.yaml`)
- "Add 'Paper towels' to the House Staples template."
- "Make a new shopping template called 'Taco night'."
- "What goes with the Zuni chicken?" / "Plan a dinner for 8 on Saturday, grill, not too much work."
- A photo of a bottle: "Add this to my bar." / "We're out of Campari." / "What can I make with this?"
- "What should we add to the library next?"

Claude will ask the reference/hyperlink questions if the source doesn't answer them, then write the file, validate it, build the site, commit and push. The site rebuilds in about a minute.

## Where things live

| What | Where |
|---|---|
| Recipes | `recipes/*.md` |
| Canonical nutrition table | `data/canonical_ingredients.csv` |
| Store sections and keyword fallbacks | `data/store_sections.yaml` |
| Shopping templates | `data/shopping_templates/*.yaml` |
| Rules Claude follows | `.claude/skills/*/SKILL.md`, `CLAUDE.md` |
| The site's HTML/CSS/JS | `site/` |

Every change is a git commit, so nothing is ever lost: the GitHub history is the backup.

## Editing by hand

You can edit any recipe file directly on GitHub (pencil icon). The format is documented in `docs/RECIPE_FORMAT.md`. A GitHub Action validates and rebuilds on every commit; if validation fails, the Actions tab shows what's wrong and the site keeps the last good version.

## Friends sending recipes

Give them two things:

- **Email**: send a recipe URL or the typed-out recipe to the submission address in `data/site.yaml` (a dedicated Gmail that forwards to the family inbox; Claude finds it by the address). The public **Send a recipe** page on the site explains this to friends.
- **Photos**: drop cookbook photos or scans into the shared Drive folder **Chef Inbox** (the link is `inbox_folder_url` in `data/site.yaml` and on the site's **Send a recipe** page). Name the file with the recipe and your name, e.g. `Grandma's pierogi - Sam.jpg`.

A Routine checks both on a schedule, converts each submission into a recipe with nutrition and a Google Doc, and emails the sender the links. Processed emails get the Gmail label `Chef/Done`; processed files move to `Chef Inbox/Processed`. To run it on demand, tell Claude "process the recipe inbox".
