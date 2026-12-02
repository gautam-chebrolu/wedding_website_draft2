# Wedding Website

The sibling [wedding messaging app](../wedding_messaging/README.md) contains the organizer
dashboard, Twilio/Firebase backend, local demo and setup guide. It is a separate
deployment; the website keeps its current chat until the messaging adapter is
configured. Guest personalization, campaigns and photo storage are later phases.

## Architecture

The website uses **Firebase Firestore** as its primary database. Google Sheets is kept as a backup (written to automatically on every RSVP submission via Apps Script).

- **Guest lookup, RSVP read/write** → Firestore `guests` collection
- **ATL walk-in RSVPs** → Firestore `atl_rsvps` collection
- **Google Sheet** → backup (fire-and-forget via Apps Script after each submit)

---

## Repository Layout

| Folder | Purpose |
|---|---|
| `pages/` | Secondary HTML pages; `index.html` remains at the project root |
| `assets/css/` | Browser stylesheets |
| `assets/js/` | Browser-side JavaScript |
| `media/` | Images, audio, and public data files |
| `scripts/firebase/` | Firestore sync, import, and export utilities |
| `api/` | Vercel serverless functions and chatbot data |
| `apps-script/` | Local source for the Google Sheets backup integration |

Vercel rewrites the existing clean public URLs (for example, `/schedule`) to
their files under `pages/`, so reorganizing the repository does not change any
guest-facing links.

---

## Spot It gallery (`/games`)

An interactive scatter of all 60 pictures from our wedding deck, with a fresh
arrangement on each visit, gentle floating motion, centered hover titles over faded artwork, and an in-place
story carousel. Selecting a picture enlarges it smoothly and nudges nearby
pictures outward; closing it lets them settle back. The carousel supports arrow buttons, Left/Right keys, swiping,
Escape, and clicking outside the selected picture. Motion can be paused and honors the guest's
reduced-motion setting. A Games link is added by the shared navigation script.

**To add our stories:** edit `media/spot-it-data.js`. Each entry has a `file`
(WebP filename), `name` (display title), `summary` (one short hover line), and
`description` (the full 2–3 sentence story). Blank copy shows a neutral coming-soon
message. The same content supplies both hover previews and the focused carousel.

The page serves only optimized WebP files from `media/spot_it/web/`. The originals
are kept outside this repository in the local sibling folder
`../wedding_spot_it_originals/`, so they are not pushed or deployed. After adding
or changing originals, regenerate the web images from that folder (or another
source folder):

```bash
npm install --no-save --package-lock=false sharp
node scripts/build-spot-it-images.js ../wedding_spot_it_originals
```

No install or build is needed to serve the checked-in site. Layout and behavior
live in `pages/games.html`, `assets/css/games.css`, and `assets/js/games.js`.
Preview locally with `node scripts/dev-server.js` and open `/games`.

## Sri Balaji Kalyanam live page (`/atl.html` or `/atl`)

The December 5 Atlanta page uses the shared live timeline, with times in Eastern
Time. Edit `LIVE_SCHEDULE.atl` in `media/live_schedule_data.js` for ceremony times.
Breakfast and lunch have expandable menus in their timeline cards, with lunch
scheduled at 12:45 PM. Prasadam has a separate expandable section. Menu content and dietary labels live in `media/atl-menu.json`; rendering
and page-specific styles live in `assets/js/atl.js` and `assets/css/atl.css`.

Preview with `/atl?now=2026-12-05T10:45`. In `/live-admin`, select **Balaji
Kalyanam** to publish announcements or delays through `live/atl`, using the same
server credentials as the other event pages. The published schedule works without
an override document. Atlanta guests can browse any menu while an event is live.

### Atlanta RSVP editor

The bottom of `/atl` looks up only `atl_rsvps` records by name/party, exact email,
or normalized phone. The server issues a two-hour grant for the selected party;
no guest collection is sent to the browser. `/api/atl-rsvp` uses the same
`FIREBASE_SERVICE_ACCOUNT` secret as `/live-admin` on Vercel. The local preview
server loads the gitignored `service-account-key.json` automatically.

The single lookup field detects names, email addresses, and phone numbers. A
single match opens automatically; multiple matches let the guest choose a party.
Personalized email links can use `/atl.html?rsvp=VALUE` (any lookup value), or
`?name=VALUE`, `?email=VALUE`, or `?phone=VALUE`. The page fills in the value and
runs the lookup on load. For example:

- `/atl.html?email=guest%40example.org`
- `/atl.html?name=Example%20Family`
- `/atl.html?phone=%2B17065550123`

Use `encodeURIComponent(value)` or `URL.searchParams.set('rsvp', value)` when
building email links so plus signs, spaces, and other characters are encoded.
Opening a link only looks up the RSVP; it does not change the response.

Each Atlanta party stores `RSVP` (`accepted` or `declined`), `attendees` (stable ID,
name, email, phone), `guests` (number of slots), and the derived contact/name arrays.
Blank slots count toward the party size; removing the last attendee declines the
party. Changing RSVP retains attendee details. Text saves on blur or a two-second
pause; responses, additions and removals save immediately. Writes use Firestore
update-time preconditions so another session's edits cannot be silently lost.
The editor never writes to the `guests` collection. The tracking dashboard reads
Atlanta responses and party sizes from `atl_rsvps` and suppresses linked roster
copies only for the Atlanta event.

`node scripts/firebase/initialize_atl_editor.js` previews missing default fields.
To initialize them, use `--apply --backup /absolute/path/outside-the-site.json`.
It preserves existing RSVP responses and attendee arrays on reruns.

## Managing the Guest List

Guests can be managed through the password-protected **Guest List Manager** at
`/guests`, or directly in **Firebase Console**. The manager supports editing all
guest details, duplicating a selected person to quickly add a party member, manual
RSVP updates, and document-ID changes for spelling corrections.

The manager uses the same browser-to-Firebase approach as the RSVP pages, with no
Vercel environment variables. Its password is currently `password`; change it in
`pages/guests.html` if desired. Changing a Document ID moves the record and preserves
other existing fields.

Deploy the revised Firestore rules before using the manager:

```bash
cd ../wedding_messaging
firebase deploy --only firestore:rules,firestore:indexes --project wedding-website-backend-5a8df
```

**Firebase Console:** https://console.firebase.google.com/project/wedding-website-backend-5a8df/firestore

### To add a guest
1. Open Firestore → `guests` collection
2. Click **Add document**
3. Set the Document ID to `firstname_lastname` (lowercase, underscore-separated), e.g. `gautam_chebrolu`
4. Add these fields:

| Field | Type | Example |
|---|---|---|
| `firstName` | string | `Gautam` |
| `lastName` | string | `Chebrolu` |
| `party` | string | `Chebrolu Family 1` |
| `groupName` | string | `Chebrolu Family` |
| `envelopeName` | string | `Gautam Chebrolu` |
| `displayName` | string | `Gautam Chebrolu` |
| `events` | array | `["Ganesh Puja", "Wedding", "Reception"]` |
| `tags` | string | `Ganesh Puja, Wedding, Reception` |
| `rsvp` | map | `{}` (empty for new guests) |
| `rsvpStatus` | string | `` (empty) |
| `rsvpTimestamp` | string | `` (empty) |
| `nutAllergy` | string | `` |
| `dietaryRestrictions` | string | `` |
| `songRequests` | string | `` |
| `email` | string | `` |
| `phone` | string | `` |

### `party` vs `groupName`
- **`party`** — the household that RSVPs together. Looking up any one member on the
  website pulls up everyone sharing the same `party` value.
- **`groupName`** — the high-level bucket used for the filter pills and section
  headers on `pages/tracking.html`. Maintained on the **GroupLookup** tab of the Google
  Sheet (`Name`, `Group`) and pushed into Firestore by `scripts/firebase/sync_from_sheet.js`.
  Current values: `Gupta Family`, `Gupta Friends`, `Chebrolu Family`,
  `Chebrolu Friends`, `Priya Friends`, `Gautam Friends`.

### Event tag names (use exactly as shown)
- `Ganesh Puja`
- `Haldi`
- `Sangeet`
- `Wedding`
- `Reception`
- `Satyanarayana Puja`
- `Atlanta Reception`

### To edit a guest
Open Firebase Console → `guests` → find the document by ID → click any field to edit inline.

### To remove a guest
Open Firebase Console → `guests` → find the document → click the three-dot menu → **Delete document**.

---

## Syncing from the Google Sheet

If you edit guest info in the Sheet (including the **GroupLookup** tab), push those
edits into Firestore with `scripts/firebase/sync_from_sheet.js`. It reads the live Sheet, diffs it
against Firestore, and writes only what actually changed.

Requires `service-account-key.json` in the project root (gitignored), and the Sheet
shared as *Anyone with the link → Viewer*.

Always preview first — the dry run prints a field-by-field diff and writes nothing:

```bash
node scripts/firebase/sync_from_sheet.js --dry-run
```

**Roster fields always come from the Sheet** — `firstName`, `lastName`, `party`,
`groupName`, `envelopeName`, `displayName`, `tags`, `events`, and the address fields.

**RSVP fields need you to pick a winner** — `rsvp`, `rsvpStatus`, `rsvpTimestamp`,
`nutAllergy`, `dietaryRestrictions`, `songRequests`, `email`, `phone`. These are
contested because the website writes RSVPs straight to Firestore and only mirrors
them to the Sheet best-effort, while you also edit the Sheet by hand.

| Command | RSVP fields |
|---|---|
| `node scripts/firebase/sync_from_sheet.js` | **Firestore wins.** The Sheet only fills in what Firestore leaves blank, so a guest's submitted RSVP is never overwritten. Use for routine roster updates. |
| `node scripts/firebase/sync_from_sheet.js --sheet-wins` | **Sheet wins where it has a value**, but a blank Sheet cell leaves a populated Firestore field alone. **Use this after editing RSVPs by hand in the Sheet.** |
| `node scripts/firebase/sync_from_sheet.js --full` | **Sheet wins absolutely, blanks included.** This *erases* Firestore values whose Sheet cell is empty — including ~56 phone numbers that came from the original CSV import and were never copied into the Sheet. Rarely what you want. |

Other flags:

```bash
node scripts/firebase/sync_from_sheet.js --groups-only # only refresh groupName
node scripts/firebase/sync_from_sheet.js --prune       # delete Firestore docs missing from the Sheet
```

Without `--prune`, documents present in Firestore but absent from the Sheet are only
*reported*, flagged if they hold submitted RSVP data. These are usually the old
spelling of a renamed guest — check the list before pruning.

The sync also refuses to let two guests with the same name overwrite each other: the
document id is `firstname_lastname`, so identical names collide. Only the first row is
synced and the collision is reported — fix it in the Sheet (e.g. add a middle initial),
since the website lookup cannot tell such guests apart either.

## Deployment

The site is deployed on **Vercel** and updates automatically on push to `main`.

### RSVP notification emails

RSVP confirmation emails are sent by the separate Google Apps Script in the local
`apps-script/Code.gs`, after the website mirrors the submission to the guest Sheet.
They include each submitted guest's email, phone, nut allergy, dietary restrictions
and song requests, including empty values shown as **Not provided**. Changed fields
are marked **Updated** and show the previous value from the Sheet backup captured
before the submission is written. That comparison reflects the last successful
Sheet backup, which can lag Firestore if a previous mirror failed. Both HTML and
plain-text emails contain these details; the couple still receives the existing
BCC (or a direct notification when no guest email is supplied).

The configured Apps Script directory is deliberately gitignored. To activate a
local change, copy the updated `apps-script/Code.gs` into **Code.gs** in the existing
Google Apps Script project. Save it, then use **Deploy > Manage deployments > Edit**,
select **New version**, and deploy the existing web app so its URL stays the same.
A Vercel deployment alone does not update these emails.

Run the local email checks without sending messages or modifying live guest data:

```bash
node --test scripts/tests/rsvp-email.test.js
```

The shared Firebase rules and indexes are owned by the messaging repository.
Run database deployments from that checkout; this website has no Firebase deployment config:
```bash
cd ../wedding_messaging
firebase deploy --only firestore:rules,firestore:indexes --project wedding-website-backend-5a8df
```

---

## Live Event Pages (`/sangeet`, `/wedding`)

Public pages that update in real time during the events: a countdown before
things start, a highlighted **Live** card, faded upcoming items, collapsed past
items, the Sangeet "Now Showing" food-station posters, and the reception
seating search.

| What to change | Where |
|---|---|
| Schedule times, titles, performance lineup, food stations | `media/live_schedule_data.js` |
| Ceremony program, ritual meanings and sources | `media/ceremony_data.js` (also used by the Wedding Day timeline) |
| Horizontal ceremony guide and clock | `pages/ceremony.html`, `assets/css/ceremony.css`, `assets/js/ceremony.js` |
| Look & feel | `assets/css/live.css` (posters: `.poster--<theme>`) |
| Engine (states, countdown, seating search) | `assets/js/live.js` |

**Preview any moment:** add `?now=` (Eastern time) to the URL, e.g.
`/sangeet?now=2026-11-20T19:40` or `/wedding?now=2026-11-21T17:15`. Add
`&speed=60` to fast-forward one minute per second. A "Preview" badge shows
while this is active.

A pulsing **● Live** pill is added to the nav automatically, but only on
Nov 20–21 (`assets/js/main.js`).

### Live controls (`/live-admin`)
Password-protected page for your phone during the event:
- **Announcement**: a banner on every guest's screen within seconds
- **Running late**: shifts the schedule from a chosen item onward
- **Now performing**: Sangeet act tracker ("Next act →")

It writes to the Firestore `live/{sangeet|wedding}` docs through
`/api/live-admin`. Browsers can only *read* those docs.

### Seating chart
```bash
node scripts/firebase/import_seating.js --dry-run   # check the CSV
node scripts/firebase/import_seating.js             # upload → Firestore seating/reception
```
Default CSV: `media/Reception Seating Chart - A-Z Seating Chart.csv`
(gitignored). Re-run whenever the chart changes.

---

## Chatbot

Answers guest questions at the bottom of `/sangeet` and `/wedding`.

- Edit published public answers in the messaging dashboard's **Knowledge** tab.
  Changes apply to SMS and website chat without redeployment.
- `api/chat.js` validates requests and streams answers through
  `api/_lib/messaging-proxy.js` to the shared messaging backend.
- Website chat requires `MESSAGING_ASSISTANT_URL` and `WEB_CHAT_SERVICE_TOKEN`.
  Missing configuration returns an unavailable response; there is no local bot.
- The OpenAI key and model are configured only in the messaging backend.
- Website event and live schedule files still power their existing pages.

### Secrets (never committed)
| Variable | Used by |
|---|---|
| `MESSAGING_ASSISTANT_URL` | shared assistant endpoint |
| `WEB_CHAT_SERVICE_TOKEN` | authenticates the website to the messaging backend |
| `LIVE_ADMIN_PASSWORD` | `/live-admin` |
| `FIREBASE_SERVICE_ACCOUNT` | `/live-admin` and `/api/atl-rsvp` on Vercel (paste the whole service-account JSON) |

Store `FIREBASE_SERVICE_ACCOUNT` as a Vercel **Secret** for both Production and
Preview environments, then redeploy. The deployed API reads this credential only
from the environment variable; it never reads a credential file. Local credential
files remain excluded from Git-based deployments through `.gitignore`.

The Firebase web configuration in `assets/js/` and the HTML pages is intentionally
public and is not a service-account credential. Access to Firestore data is
controlled by the canonical `firestore.rules` in the messaging repository.

- **Vercel:** Project → Settings → Environment Variables → add each one →
  redeploy.
- **Local:** copy `.env.example` → `.env.local`, fill it in, then run
  `node scripts/dev-server.js` and open http://localhost:3001. `.env*` and
  `.vercel/` are gitignored. Before pushing, `git status` should never list
  `.env.local`.

## Shared chat knowledge

Website chat uses the messaging API through the server-only
MESSAGING_ASSISTANT_URL and WEB_CHAT_SERVICE_TOKEN variables. Published facts live
in Firestore and are edited in the messaging dashboard. The browser never reads
private knowledge collections directly. Removing either setting disables website
chat; it does not switch to a separate facts file or assistant.

The website deploys independently from its own repository root. Moving this local
checkout does not require changing Vercel's repository root-directory setting.
Database rules/indexes have one deployment owner in messaging.

Website schedule files remain the source for its live pages; schedule changes
also require a reviewed Firestore snapshot publication in messaging. Editing a
written Knowledge fact does not update schedule times.


## Food menus (`/food`, `/food-sangeet`, `/food-haldi`)

Text-first, printable menus with dietary checkboxes. Matches must satisfy every
selected preference; highlighting keeps the full menu visible by default. Guests
can optionally show only matches. The pages work as complete menus without JavaScript.

- `/food`: Wedding (breakfast, post-baraat refreshments and lunch) + Reception.
- `/food-sangeet`: Sangeet + Wedding + Reception.
- `/food-haldi`: Haldi + Sangeet + Wedding + Reception.

Food is hidden from the main navigation while testing. Open the menu URLs directly.
Share the expanded links directly with the appropriate invitees; the pages do not link to the other audience versions. These
are public, unlisted pages with `noindex`, not authenticated invitation checks.

**To change dishes, labels or event assignments:** edit `media/food-menu.json`,
then run `node scripts/build-food-pages.js` and include the regenerated three
`pages/food*.html` files. Move an item or course between events in that data file.
Each item’s `translation` field supplies the small italic English description beneath its name.
To change layout or interactions, edit `assets/css/food.css`, `assets/js/food.js`
and the HTML template in `scripts/build-food-pages.js`.

Current source: the supplied Uthsaav Lunch, Reception and Sangeet PDFs printed
November 17, 2026 (`Priya Gautam … - Uthsaav (1).pdf`). Equipment quantities,
serving instructions and source-document links are omitted from guest menus.
Haldi labels follow the organizer’s November 17 corrections: everything is
vegetarian; Veg Manchow Soup, veg spring rolls, both entrées and chili garlic
fried rice are also vegan. Hakka noodles with paneer remain vegetarian, and
Gajar Halwa contains nuts. Haldi gluten-free labels have not been supplied.
Tags: `v` vegetarian, `vg` vegan, `gf` gluten-free, `nuts` contains nuts. Vegan
implies vegetarian for matching. Dairy-free labels and filtering have been removed.
The Nut-free checkbox highlights every dish without a `nuts` tag, including
dishes with no tags. These items automatically display a Nut-free label; no
explicit `nf` tag is needed. Adding `nuts` removes that label and excludes the
dish from Nut-free matches. This is an absence-of-listed-nuts convention, not a
caterer certification. The organizer confirmed that dishes without an explicit
Contains nuts label should be labeled Nut-free.
Use `review` to explain conflicting labels; do not include a disputed tag until
confirmed. The latest PDFs resolve the old yogurt rice and reception raita vegan
conflicts: both are now vegetarian and gluten-free. Chole and bhatura are separate menu items so chole
can match Gluten-free without including the bread. Bullet naan remains on the
Sangeet menu per organizer confirmation. Cross-contact and soy-oil notes stay visible even
when filtering. See [the November 17 review](docs/food-menu-review-2026-11-17.md)
for major changes and source questions.

Run the local food checks with `node --test scripts/tests/food.test.js`.

### Ceremony guide (`/ceremony`)

The 16 moments use the organizer's November 21, 2026 program in Eastern Time.
The guide shows large ritual cards with descriptions and meanings, a scrollable
program timeline, the current ritual's progress, and a countdown to the next
moment. Guests can swipe, use arrows, choose a timeline moment, or navigate the
card rail with Arrow Left/Right and Home/End. Horizontal browsing pauses following;
"Return to live" resumes it. Clicking the active follow control pauses it.
Vertical reading does not pause the clock. It honors reduced motion and catches
up immediately after the tab becomes visible.

The clock follows scheduled rather than priest-confirmed progress, including
gaps between rites. Test a moving preview with
`/ceremony?now=2026-11-21T10:51:59&speed=60`; the visible preview clock advances
one simulated minute per real second. With no preview, all displayed times use
Eastern Time regardless of the guest's location.

The ceremony data script must precede `live_schedule_data.js` in browser pages.
Node consumers load it through `require`. Run `node --test scripts/tests/*.test.js`.
The messaging repository has an explicit import/publication workflow documented
in its `docs/ceremony-knowledge-update.md`; deploying this website does not update
Firestore knowledge automatically.
