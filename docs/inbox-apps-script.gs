/**
 * ChefBot Inbox: watches the recipe-submission address, answers the sender right away, and hands
 * submissions to ChefBot. Runs in the Google account that receives the submission mail.
 * Setup: docs/INBOX_API.md.
 *
 * Every 5 minutes, check():
 *   - new mail to the address gets the acknowledgement email and the label ChefBot/Todo;
 *   - a thread where the sender has written again since ChefBot's last email (an answer to a
 *     question, or a correction after "done") goes back to ChefBot/Todo;
 *   - a thread ChefBot took more than 3 hours ago and never finished goes back to ChefBot/Todo;
 *   - when something new reached Todo, it starts the ChefBot inbox scheduled task (FIRE_URL, FIRE_TOKEN);
 *   - when someone pressed "Make ahead?" on the site, it starts the same task (only if LISTS_API is set).
 *
 * Web app: every request is a POST with JSON {secret, action, ...}, sent by scripts/inbox.py.
 *   claim    one time: sets the secret, the address, the household name and the summary address
 *   config   change the address / household / summary address
 *   take     moves up to `max` Todo threads to ChefBot/Working and returns their messages and attachments
 *   reply    replies to the sender in a thread; state 'waiting' (ChefBot asked a question) or 'done'
 *   release  puts a Working thread back in Todo
 *   skip     marks a thread done without replying (spam, not a recipe)
 *   notify   emails the household summary address (and only that address)
 *   status   counts per label and the result of the last start
 *
 * Set by hand in Project Settings > Script properties: FIRE_URL and FIRE_TOKEN (from the scheduled
 * task's API trigger). Never put them in the repository. LISTS_API is optional: the lists web app URL.
 */
var L = {seen: 'ChefBot/Seen', todo: 'ChefBot/Todo', working: 'ChefBot/Working', waiting: 'ChefBot/Waiting', done: 'ChefBot/Done'};
var STUCK_MS = 3 * 3600 * 1000;      // a taken thread not finished after this goes back to Todo
var REFIRE_MS = 3 * 3600 * 1000;     // Todo still not empty this long after a start: start again
var AHEAD_PER_DAY = 6;               // most starts a day for "Make ahead?", because anyone can open the site
var MAX_ATTACH = 20 * 1024 * 1024;   // per take, total attachment bytes returned
var MIN_IMAGE = 15 * 1024;           // smaller inline images are logos and signatures

function props() { return PropertiesService.getScriptProperties(); }

function label(name) { return GmailApp.getUserLabelByName(name) || GmailApp.createLabel(name); }

function me() { return Session.getEffectiveUser().getEmail().toLowerCase(); }

function addressOf(from) {
  var m = String(from || '').match(/<([^>]+)>/);
  return (m ? m[1] : String(from || '')).trim().toLowerCase();
}

function isMine(msg) {
  var a = addressOf(msg.getFrom());
  var own = (props().getProperty('ADDRESS') || '').toLowerCase();
  return a === me() || (own && a === own) || a.replace(/\+[^@]*@/, '@') === me();
}

function isAuto(msg) {
  var a = addressOf(msg.getFrom());
  if (/mailer-daemon|postmaster|no-?reply|do-?not-?reply/.test(a)) return true;
  var auto = (msg.getHeader('Auto-Submitted') || '').toLowerCase();
  if (auto && auto !== 'no') return true;
  if (/bulk|junk|list/i.test(msg.getHeader('Precedence') || '')) return true;
  return !!(msg.getHeader('List-Id') || msg.getHeader('List-Unsubscribe'));
}

/** The newest message in the thread written by someone other than ChefBot, or null. */
function lastFromSender(thread) {
  var msgs = thread.getMessages();
  for (var i = msgs.length - 1; i >= 0; i--) if (!isMine(msgs[i])) return msgs[i];
  return null;
}

function ackText() {
  var family = props().getProperty('FAMILY');
  return 'Hi, this is ChefBot, ' + (family ? family + "'s" : 'a family') + ' recipe assistant. Your email arrived.\n\n' +
    '__What happens next:__\n\n' +
    '1. I read the recipe and add it to the family library, usually within 30 minutes.\n' +
    "2. If anything is unclear, I'll email you a question. Just reply to that email.\n" +
    "3. When it's done, you'll get a link to the recipe page and a printable Google Doc.\n\n" +
    'Thank you,\nChefBot\n';
}

/**
 * Every email goes out as HTML as well as plain text. Gmail hard-wraps plain-text mail at about
 * 70 characters, which put line breaks in the middle of sentences.
 *   - blank lines separate paragraphs; inside one, a line break is kept only before a list item
 *     ("1. ", "- ") or after a short line (a sign-off, "Recipe page: ..."), so a body that was
 *     already wrapped by hand reads as whole sentences again; a line that is only a link
 *     ("Recipe page:" / link / "Printable Google Doc:" / link) is never joined to its neighbours;
 *   - __text__ is italic and underlined; links are clickable.
 */
function plain(text) { return String(text).replace(/__(.+?)__/g, '$1'); }

function toHtml(text) {
  function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function inline(s) {
    return esc(s)
      .replace(/__(.+?)__/g, '<i><u>$1</u></i>')
      .replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, '<a href="$1">$1</a>');
  }
  var item = /^\s*(\d+[.)]|[-*•])\s/;
  var url = /^\s*https?:\/\/\S+\s*$/;  // a link on a line of its own keeps that line
  var paras = String(text).replace(/\r/g, '').trim().split(/\n\s*\n/).map(function (para) {
    var lines = [];
    para.split('\n').forEach(function (line) {
      var prev = lines.length ? lines[lines.length - 1] : null;
      if (prev !== null && prev.length >= 55 && !item.test(line) && /\S/.test(line) &&
          !url.test(prev) && !url.test(line)) {
        lines[lines.length - 1] = prev.replace(/\s+$/, '') + ' ' + line.trim();
      } else {
        lines.push(line);
      }
    });
    return '<p style="margin:0 0 1em 0">' + lines.map(inline).join('<br>') + '</p>';
  });
  return '<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.45">' + paras.join('') + '</div>';
}

function mailOptions(text) { return {name: 'ChefBot', htmlBody: toHtml(text)}; }

function move(thread, from, to) {
  if (from) thread.removeLabel(label(from));
  if (to) thread.addLabel(label(to));
}

/** Runs every 5 minutes (install() sets this up). */
function check() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try {
    var p = props(), addr = (p.getProperty('ADDRESS') || '').toLowerCase();
    if (!addr) return;
    var now = Date.now(), fresh = 0;

    // 1. New submissions.
    var q = '{deliveredto:' + addr + ' to:' + addr + ' cc:' + addr + '} newer_than:3d -in:sent';
    GmailApp.search(q, 0, 30).forEach(function (t) {
      if (t.getLabels().some(function (l) { return l.getName().indexOf('ChefBot/') === 0; })) return;
      var msg = lastFromSender(t);
      t.addLabel(label(L.seen));
      if (!msg || isAuto(msg)) { move(t, null, L.done); p.setProperty('HANDLED_' + t.getId(), String(now)); return; }
      var who = addressOf(msg.getFrom()), cache = CacheService.getScriptCache();
      var n = Number(cache.get('ack_' + who) || 0);
      if (n < 5) { var ack = ackText(); msg.reply(plain(ack), mailOptions(ack)); cache.put('ack_' + who, String(n + 1), 21600); }
      move(t, null, L.todo);
      fresh++;
    });

    // 2. The sender wrote again after ChefBot's last email.
    [L.waiting, L.done].forEach(function (name) {
      label(name).getThreads(0, 100).forEach(function (t) {
        if (now - t.getLastMessageDate().getTime() > 30 * 86400000) return;
        var handled = Number(p.getProperty('HANDLED_' + t.getId()) || 0);
        var msg = lastFromSender(t);
        if (!handled || !msg || isAuto(msg) || msg.getDate().getTime() <= handled) return;
        move(t, name, L.todo);
        fresh++;
      });
    });

    // 3. Taken but never finished.
    label(L.working).getThreads(0, 100).forEach(function (t) {
      var taken = Number(p.getProperty('TAKEN_' + t.getId()) || 0);
      if (now - taken > STUCK_MS) { move(t, L.working, L.todo); fresh++; }
    });

    var waiting = label(L.todo).getThreads(0, 1).length > 0;
    var lastFire = Number(p.getProperty('LAST_FIRE') || 0);
    if (fresh > 0 || (waiting && now - lastFire > REFIRE_MS)) {
      if (waiting) fire(label(L.todo).getThreads(0, 50).length + ' recipe email thread(s) waiting in ChefBot/Todo.');
    }
    try { checkAhead(now); } catch (err) { p.setProperty('AHEAD_ERROR', new Date().toISOString() + ' ' + err); }   // never in the way of the mail
  } finally {
    lock.releaseLock();
  }
}

/**
 * "Make ahead?" questions from the site wait in the row "Make ahead" of the shared lists sheet. A new one starts the
 * scheduled task. Nothing from the sheet is passed on: ChefBot reads the row itself and only accepts the library's own drinks.
 */
function checkAhead(now) {
  var p = props(), api = p.getProperty('LISTS_API');
  if (!api) return;
  var got = JSON.parse(UrlFetchApp.fetch(api + '?list=' + encodeURIComponent('Make ahead')).getContentText());
  var asked = (got.state && got.state.asked) || {}, last = Number(p.getProperty('AHEAD_LAST') || 0), newest = last;
  Object.keys(asked).forEach(function (s) {
    var q = asked[s] || {}, t = Number(q.t) || 0;
    if (/^[a-z0-9-]{1,80}$/.test(s) && !q.started && t <= now + 60000 && t > newest) newest = t;
  });
  if (newest === last) return;
  var day = new Date(now).toISOString().slice(0, 10), count = (p.getProperty('AHEAD_COUNT') || '').split(' ');
  var n = count[0] === day ? Number(count[1]) : 0;
  if (n >= AHEAD_PER_DAY) return;      // still waiting tomorrow
  p.setProperty('AHEAD_LAST', String(newest));
  p.setProperty('AHEAD_COUNT', day + ' ' + (n + 1));
  fire('Make ahead question(s) waiting.');
}

/** Starts the ChefBot inbox scheduled task through its API trigger. */
function fire(text) {
  var p = props(), url = p.getProperty('FIRE_URL'), token = p.getProperty('FIRE_TOKEN');
  p.setProperty('LAST_FIRE', String(Date.now()));
  if (!url || !token) { p.setProperty('LAST_FIRE_RESULT', 'FIRE_URL or FIRE_TOKEN not set'); return; }
  var r = UrlFetchApp.fetch(url, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: {'Authorization': 'Bearer ' + token, 'anthropic-beta': 'experimental-cc-routine-2026-04-01', 'anthropic-version': '2023-06-01'},
    payload: JSON.stringify({text: text})
  });
  p.setProperty('LAST_FIRE_RESULT', new Date().toISOString() + ' HTTP ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 300));
}

/** Run once from the editor: authorizes the script and installs the 5-minute check. */
function install() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'check') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('check').timeBased().everyMinutes(5).create();
  for (var k in L) label(L[k]);
  Logger.log('Installed. Signed in as ' + me());
}

function doGet() { return out({ok: true, service: 'chefbot-inbox'}); }

function doPost(e) {
  try {
    return out(handle(JSON.parse(e.postData.contents)));
  } catch (err) {
    return out({ok: false, error: 'exception', detail: String(err)});
  }
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function handle(req) {
  var p = props(), secret = p.getProperty('SECRET');
  if (req.action === 'claim') {
    if (secret) return {ok: false, error: 'already claimed'};
    if (!req.secret || req.secret.length < 32 || !req.address) return {ok: false, error: 'bad claim'};
    p.setProperty('SECRET', req.secret);
    return configure(req);
  }
  if (!secret || req.secret !== secret) return {ok: false, error: 'forbidden'};
  if (req.action === 'config') return configure(req);
  if (req.action === 'status') return status();
  if (req.action === 'take') return take(Math.max(1, Math.min(Number(req.max) || 1, 5)));
  if (req.action === 'notify') {
    var to = p.getProperty('SUMMARY');
    if (!to) return {ok: false, error: 'no summary address'};
    var body = String(req.body || '');
    GmailApp.sendEmail(to, String(req.subject || 'ChefBot inbox'), plain(body), mailOptions(body));
    return {ok: true, to: to};
  }

  var t = GmailApp.getThreadById(req.thread);
  if (!t || !t.getLabels().some(function (l) { return l.getName() === L.seen; })) return {ok: false, error: 'not a ChefBot thread'};
  var cur = t.getLabels().map(function (l) { return l.getName(); }).filter(function (n) { return n !== L.seen && n.indexOf('ChefBot/') === 0; });
  // Anything the sender writes after ChefBot took the thread counts as new, so it comes back to Todo.
  var since = String(Number(p.getProperty('TAKEN_' + t.getId())) || Date.now());
  function setState(to) {
    cur.forEach(function (n) { t.removeLabel(label(n)); });
    t.addLabel(label(to));
    p.deleteProperty('TAKEN_' + t.getId());
  }
  if (req.action === 'release') { setState(L.todo); return {ok: true}; }
  if (req.action === 'skip') { setState(L.done); p.setProperty('HANDLED_' + t.getId(), since); return {ok: true}; }
  if (req.action === 'reply') {
    if (req.state !== 'waiting' && req.state !== 'done') return {ok: false, error: 'state must be waiting or done'};
    if (!req.body) return {ok: false, error: 'empty body'};
    var msg = lastFromSender(t);
    if (!msg) return {ok: false, error: 'no sender message'};
    msg.reply(plain(req.body), mailOptions(String(req.body)));
    setState(req.state === 'waiting' ? L.waiting : L.done);
    p.setProperty('HANDLED_' + t.getId(), since);
    if (req.slug) p.setProperty('SLUG_' + t.getId(), String(req.slug));
    return {ok: true, to: addressOf(msg.getReplyTo() || msg.getFrom())};
  }
  return {ok: false, error: 'unknown action'};
}

function configure(req) {
  var p = props();
  if (req.address) p.setProperty('ADDRESS', String(req.address).toLowerCase());
  if (req.family !== undefined) p.setProperty('FAMILY', String(req.family));
  if (req.summary) p.setProperty('SUMMARY', String(req.summary));
  return {ok: true, address: p.getProperty('ADDRESS'), family: p.getProperty('FAMILY'), summary: p.getProperty('SUMMARY'), account: me()};
}

function status() {
  var p = props(), counts = {};
  for (var k in L) if (k !== 'seen') counts[k] = label(L[k]).getThreads(0, 100).length;
  return {ok: true, account: me(), address: p.getProperty('ADDRESS'), counts: counts,
          fire_set: !!(p.getProperty('FIRE_URL') && p.getProperty('FIRE_TOKEN')),
          last_fire: p.getProperty('LAST_FIRE_RESULT') || '',
          check_installed: ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'check'; })};
}

function take(max) {
  var p = props(), budget = MAX_ATTACH, now = Date.now();
  var threads = label(L.todo).getThreads(0, max).map(function (t) {
    move(t, L.todo, L.working);
    p.setProperty('TAKEN_' + t.getId(), String(now));
    var asked = !!p.getProperty('HANDLED_' + t.getId());
    return {
      id: t.getId(), subject: t.getFirstMessageSubject(), followup: asked, slug: p.getProperty('SLUG_' + t.getId()) || '',
      messages: t.getMessages().map(function (m) {
        var atts = isMine(m) ? [] : m.getAttachments({includeInlineImages: true}).map(function (a) {
          var size = a.getSize(), type = a.getContentType(), info = {name: a.getName(), type: type, size: size};
          if (/^image\//.test(type) && size < MIN_IMAGE) return null;
          if (size > budget) { info.skipped = 'too large for one pass'; return info; }
          budget -= size;
          info.data = Utilities.base64Encode(a.getBytes());
          return info;
        }).filter(function (x) { return x; });
        return {id: m.getId(), from: m.getFrom(), date: m.getDate().toISOString(), chefbot: isMine(m),
                text: m.getPlainBody().slice(0, 30000), attachments: atts};
      })
    };
  });
  return {ok: true, threads: threads};
}
