# Recipe inbox by email

Friends email a recipe (a link, typed text, or photos and PDFs attached) to the submission address (`submission_email` in `data/site.yaml`). Within about 5 minutes they get an acknowledgement. ChefBot then adds the recipe, emails them a question if something is unclear (and waits for the answer), and finally emails the recipe page and the Google Doc.

How it fits together:

- **ChefBot Inbox**, a small Apps Script (`docs/inbox-apps-script.gs`) in the Gmail account that receives the submission mail. It checks the mail every 5 minutes, sends the acknowledgement, keeps track of each thread with labels (`ChefBot/Todo`, `Working`, `Waiting`, `Done`), and starts ChefBot when there is something to do. It only reads and labels mail in that account and replies to senders; it has no access to Google Drive.
- **The ChefBot inbox scheduled task** in Claude Code. It has no schedule of its own: the script starts it through its API trigger, so it costs nothing on days when no recipe arrives.
- **`scripts/inbox.py`**, which ChefBot uses to collect the mail from the script and send replies. The procedure is `.claude/skills/inbox-processing/SKILL.md`.

## One-time setup

### 1. The script (signed in to Google as the account that receives the submission mail)

1. Go to https://script.new. Name the project **ChefBot Inbox**.
2. Delete the sample code, paste the contents of `docs/inbox-apps-script.gs`, press Save.
3. In the function menu at the top choose **install**, press **Run**, and approve the permissions it asks for (read, label and send mail; run on a timer; contact an outside service). This creates the `ChefBot/...` labels and the 5-minute check.
4. **Deploy → New deployment**. Click the gear next to "Select type" and choose **Web app**. Execute as: **Me**. Who has access: **Anyone**. Press **Deploy**.
5. Copy the web app URL and give it to Claude ("the inbox API URL is …").

Claude puts the URL in `data/site.yaml` as `inbox_api` and runs `python3 scripts/inbox.py --setup --address <the submission address>`. That hands the script a secret (kept in `~/.config/chefbot/inbox_secret` on the computer, never in the repository), the address to watch, the household name for the acknowledgement and the address for summaries.

### 2. Let the script start ChefBot (signed in to claude.ai)

1. Open https://claude.ai/code/routines and the task **ChefBot inbox**. Open the menu next to its name → **Edit**.
2. In the **Trigger** row press **+** → **API**. Copy the **Fire URL**, then press **Generate token** and copy the token (it is shown once).
3. Back in the ChefBot Inbox script: **Project Settings** (gear, left bar) → **Script properties** → add `FIRE_URL` with the Fire URL and `FIRE_TOKEN` with the token. Save.

The token stays in the script's properties. Don't paste it into a chat or the repository. If it leaks, press **Regenerate** on the task and put the new one in the property.

### 3. Test, then go live

Claude sends a test email to the address and checks each step: the acknowledgement, a question, an answer, and the "done" email. When that works, Claude sets `submission_email`, which turns on the site's **Send a recipe** page.

### 4. Optional: answer "Make ahead?" by itself

The site's **Make ahead?** button puts its question in the shared lists sheet (`docs/DRINKS.md`). With this step the script looks there every 5 minutes too and starts ChefBot, at most 6 times a day. Without it, the Ask page asks the person to send the question to Claude.

1. Signed in to Google as the account that runs the script, open **ChefBot Inbox**, replace the code with the current `docs/inbox-apps-script.gs`, and press **Save**. The 5-minute check uses the saved code, so there is nothing to deploy.
2. **Project Settings → Script properties** → add `LISTS_API` with the value of `lists_api` from `data/site.yaml`. Save.
3. Claude adds to the scheduled task's instructions that a "Make ahead" start runs the `make-ahead` skill, sets `make_ahead_auto: true` under `ask` in `data/site.yaml`, and tests it with one drink.

If nothing starts, look at the script properties `AHEAD_ERROR` and `LAST_FIRE_RESULT`.

## Checking on it

- `python3 scripts/inbox.py status`: threads per label, whether the start URL is set, and the result of the last start.
- In the script editor, **Executions** (left bar) shows every 5-minute check and any error.
- A thread stuck in `ChefBot/Working` for 3 hours goes back to Todo by itself. A thread in Todo that has not been picked up after 3 hours makes the script start ChefBot again.

## Changing the script later

Edit it, then **Deploy → Manage deployments → edit → Version: New version → Deploy**. The URL stays the same. The acknowledgement text is `ackText()` in the script. Every email is sent as HTML as well as plain text (`toHtml()`): Gmail hard-wraps plain-text mail at about 70 characters, which split sentences mid-line. `__words__` is italic and underlined.
