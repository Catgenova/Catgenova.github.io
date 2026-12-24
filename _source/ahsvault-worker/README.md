# AH Vault (Cloudflare Worker + Google Drive)

`pere.games/ahsvault/` is a private workspace for the AH Summoners remake:
characters, their portrait and spritesheets, and battle narration. The page
(`ahsvault/` in this repo) is public HTML with nothing secret in it. This
Worker is the gatekeeper. It lets in only the emails in `ALLOWED_EMAILS` and
acts as the vault's Google account, so every file is owned by (and stored in)
that account's Drive.

```
pere.games/ahsvault  ──(Google sign-in, approved emails only)──▶  Worker  ──▶  owner's Google Drive
                                                                                AH Summoners/
                                                                                  AH Summoners Data   (Sheet)
                                                                                  Characters/c001_tigris/…
```

## What ends up in Drive

```
AH Summoners/
  AH Summoners Data               Google Sheet, tabs:
                                    Characters  ID · Name · Element · Class · Stars · Sect · Created By · Updated ·
                                                Lore (up to 10,000 characters) ·
                                                Scale (how big the hero stands in the game, 0.5 to 1.5; blank is 1). Skills live on the Kits tab. Sheets made
                                                earlier lose their old Skill 1-3 / Positional / Hero Passive columns the
                                                first time the Worker reads them; any text in them goes to Old skill text.
                                    Scenes      Stage · Phase (pre/post) · L1 L2 L3 R1 R2 R3 · Comments · Submitted By · Updated · Background (blank: the stage's own; or Clearing … Volcano, none) · Status (draft, ready, approved: only approved scenes go to the Unity export)
                                    Lines       Stage · Phase · # · Speaker · Text · Emoter · Emote
                                                (Speaker and Emoter: a character's name, or LALL / RALL / ALL for
                                                the left slots, the right slots or everyone; Emote: laugh, react or
                                                mad, played by the emoter during the line; a blank Emoter means the
                                                speaker)
  Characters/
    c001_tigris/
      c001_tigris_idle.png        spritesheet: equal cells, left to right, top to bottom
      c001_tigris_idle.json       frame size, columns, rows, frame count, fps, loop (for Unity)
      … idle1, idle2, skill1, skill2, skill3, death           battle animations
      c001_tigris_portrait_idle.png (+ .json)                 dialogue portraits: bust
      … portrait_talk, portrait_laugh, portrait_react,        spritesheets, same format
        portrait_mad
      previews/c001_tigris_idle.webp   looping preview the site shows
```

- **IDs never change.** `c001` stays `c001` forever. Renaming a character
  renames its folder and files, and updates its name in Scenes and Lines.
  For Unity, key on the ID.
- **Uneven sheets are repacked.** If a sheet's width doesn't split evenly
  into its frames (2000 px / 9 frames), the upload page repacks the frames
  into equal cells (9 × 223 px) without moving any pixel inside its frame.
  Unity can then use Sprite Editor > Slice > Grid By Cell Size with the
  `.json`'s `frameWidth` × `frameHeight`.
- **Re-uploading replaces the same Drive file.** Drive keeps the older
  versions under the file's *Manage versions*. Removing a slot moves its files
  to the Drive trash.
- **Edit the Sheet freely.** Editing it by hand is fine: the site reads it
  fresh every time. Keep the column order, and add new columns only at the
  end. Rows in Scenes and Lines are re-sorted by stage whenever a scene is
  saved from the site.
- **Files added by hand are invisible.** The Worker can only see files it
  created itself (Google's `drive.file` permission), so anything dropped into
  the folder by hand in Drive won't show on the site.

## Environments (the Environments tab, the Sheet's Environments tab)

Backgrounds at full resolution: battlefields, menus, scenes. **+ Add environments** takes one picture or several; each
becomes the next code (`e-001`, `e-002`…) with a row on the Sheet's Environments tab (ID · Name · File · Created By ·
Updated), named after its file until it's renamed on its page. The picture (PNG, JPEG or WebP, up to 30 MB) is kept
exactly as uploaded in Drive under `Environments/` as `e-001.png`, with a small WebP preview beside it for the tiles;
replacing it keeps the code. The export lists them under `environments`, and each picture in `assets` (char = the
code, slot `image`, kind `image`, with its width and height). The game doesn't read them yet.

## MC portraits (the MC tab, the Sheet's MC tab)

The player's own art: the main character. **+ Add portrait** on the MC tab makes the next code (`m-001`, `m-002`…),
a row on the Sheet's MC tab (ID · Name · Created By · Updated) and a folder in Drive under `MC/`. The name is only a
label for the team; the game and narration go by the code, which never changes.

- **Art slots** (spritesheets, uploaded like a hero's, saved as `m-001_<slot>.png`): battle `idle`, `idle1`–`idle4`,
  `skill1`–`skill3`; portraits `portrait_idle`, `portrait_idle1`–`portrait_idle4`, `portrait_talk`,
  `portrait_laugh`, `portrait_react`, `portrait_mad`.
- **In the game** players choose one of `m-001`–`m-008` as their profile portrait when they start, and unlock the
  others from achievements; hero portraits are no longer offered.
- **In narration** a dialogue slot, speaker or emoter can be **MC**, as well as a hero. MC is a variable: the game puts
  the player's chosen portrait (their `m-###`) in its place, so the codes themselves aren't offered. A hero can't be
  named `MC` or like a code.
- **Deleting** a portrait removes its row and sends its art to the Drive trash; narration naming it keeps the code.
- **API**: `POST /api/mc { name? }`, `PUT /api/mc/<id> { name }`, `DELETE /api/mc/<id>`; art through
  `/api/assets/<id>/<slot>` as for heroes. `/api/state` and `/export/manifest` carry `mc` (id, name, updated; no
  emails in the export), and the portraits' files are in `assets` under their code.

## Bosses (the Bosses tab, the Sheet's Bosses tab)

A boss gets a code (`b-001`, `b-002`…) that never changes, and a name. Each
boss has **three stages**, and each stage has its own kit and its own art.

- **Sheet:** one row per boss on the **Bosses** tab: ID · Name · Created By ·
  Updated · Stage 1 Kit · Stage 2 Kit · Stage 3 Kit (each kit as JSON, in the
  heroes' kit format). Boss kits are not on the Kits tab.
- **Kits:** a stage's **Build kit** opens the kit builder on that stage
  (`#/skills/builder/b-001-2`). The score is shown for comparison only: a
  boss answers to no star budget. Stages have no skill icons or battle-effect
  recipes yet.
- **Art:** twelve slots per stage (eleven on the last), uploaded and sliced like a hero's:
  `idle`, `idle1`, `skill1`, `skill2`, `skill3`, `death`, `stageup` (the change
  into the next stage: stages 1 and 2 only), and the portraits
  `portrait_idle` (shown as "Portrait"), `portrait_laugh`, `portrait_mad`,
  `portrait_talk`, `portrait_react`. Files go to Drive under
  `Bosses/b-001/b-001-2/` as `b-001-2_<slot>.png` (+ `.json`, + preview).
- **API:** `POST /api/bosses`, `PUT|DELETE /api/bosses/<id>`,
  `PUT /api/bosses/<id>/kit/<1-3>` (`{ kit }`, or `{ kit: null }` to clear),
  and art through `/api/assets/<id>-<stage>/<slot>`.
- **Export:** the manifest has `bosses` (each with `stages: [{ stage, art,
  kit }]`) and `bossAssets` (the stages' files, `char` = the stage's `art`
  code). Boss files are kept out of `assets`, so a game that doesn't read
  bosses yet downloads none of them.
- Deleting a boss removes its row and kits, and sends every stage's art to
  the Drive trash.

## Art tasks (the Sheet's Tasks tab)

The Tasks tab on the site is a board of art requests with four columns:
Request, In process, In review and Completed. Each card is one row on the
Sheet's **Tasks** tab:

`ID · Character ID · Character · Slots · Status · Rank · Note · Created By · Created · Updated By · Updated · Archived`

- **Columns:** Slots are slot keys separated by commas (`portrait, idle, skill1`).
  Status is the column's name. Rank orders cards within a column.
- **The tab is added automatically.** Sheets made before the board existed
  get it on first use.
- **Archiving keeps the row.** Archiving a Completed card only fills in
  Archived: the card leaves the board, and the row stays as the log.
- **Renames carry over.** Renaming a character also renames it on this tab.

## Chat and Sitelog (the Sheet's Chat and Log tabs)

- **Chat:** one row per message: `At · By · Name · Text`. The site shows the
  latest 300 messages; the whole history stays on the tab.
- **Log:** one row per change made through the site:
  `At · By · Name · Area · Action · Target · Summary · Link · Drive`.
  - Area is Characters, Art, Narration, Storymap, Tasks, Skills or Moderation.
  - Link is the vault page that was changed (for example `#/c/c001` or
    `#/tasks/card/t0003`).
  - Drive is the uploaded file, for art.
  - Storymap edits are logged at most once every 5 minutes per person.
  - Edits made directly in the Sheet aren't logged.
- **Names** come from each person's Google first name, carried in their
  session. Anyone signed in before this was added should sign out and back in
  once to show their name instead of their email.
- Both tabs are added to the Sheet automatically on first use.

## Moderation (the game's chat)

The Moderation tab shows AH Summoners' in-game chat (the global channel and every guild's, the last 24 hours: the
game deletes older messages) as players typed it, the word filter's version beside it, and who is muted. Anyone in
the vault can mute a player for an hour, a day, a week, a month or for good, unmute them, or remove a message; each
goes to the Sitelog under Moderation, with the moderator's first name (the game stores that name with the mute,
never an email).

The Worker doesn't hold the game's database keys. It calls the game's `moderation` edge function
(`ahsummoners-unity/supabase/functions/moderation`), which can only do those four things, with a shared key:

| Where | Name | Value |
|---|---|---|
| This Worker (Settings › Variables and Secrets) | `AHS_MODERATION_KEY` | **Secret**: a long random string |
| The game's Supabase project (Edge Functions › Secrets) | `MODERATION_KEY` | the same string |

Without it the tab says "Worker setting AHS_MODERATION_KEY is missing".

## Mindmap (`ahsvault/sectmap.js`, nothing stored)

`#/mindmap` draws every sect as a light in a dark space you can move through, the whole of it turning very slowly
(once round in about nine minutes; the Turning box stops it, and it stays still for anyone who asks their device for
less motion). The races stand on a ball, the elements on a small one inside it; a sect is pulled toward the race it
is filed under (the Roadmap's races, with the web game's three built in) and toward the elements its heroes are, and
its heroes circle it in their element's colour, bigger with each star and shaped by role (the last word of the
class: a triangle attacks, a square tanks, a cross supports, round when no class is set; the first word is the filling: solid
in the front line, a rim with a dot in the centre, hollow at the back), and are named once the eye
is close. Names keep their side and glide or fade to a new place rather than jump. Two sects get a white arc when heroes of both stand or speak in the
same Narration scene (a scene's slots and its lines' speakers, matched to heroes by name). Ties are arcs with motes
streaming along them, each race's sects sit in a haze of its colour, and a sect sends out rings when the Sitelog has a
change from the last seven days for it: one of its heroes (Characters, Art, Skills), its own page, or a scene its
heroes are in. A sect's own panel lists them under "Changed this week", by area and age, never by who. With nothing picked and no chip on there is no side panel: the map has the whole width. Drag looks around, the
wheel or two fingers moves in and out, W A S D or the arrows fly, Q and E sink and rise, shift-drag slides; a tapped
light is flown to (the eye draws back, swings round and comes in) while what is not tied to it fades. "Constellation"
shows one kind of tie as sharp straight lines with every sect named and nothing else, and "Save picture" downloads
the view as a PNG. The lights are drawn with WebGL (no library: points and arcs added together, a glow pass, and
lights away from where the eye looks drawn wider and fainter), the names and outlines on a plain canvas over it; a
browser without WebGL gets a message instead. A hero can be picked too: its dot from close by, its name in its sect's list, or the find box. The side panel then
says how it is used in the game over the days chosen (fights and rank, pick rate, win rate against the fights without
it, stars and level when fielded, damage and healing a fight, owners, arena defenses, the Hero usage tab's balance
flags, then by mode, where it fights most and who it is fielded with), and white lines on the map lead to its six most
usual partners. Those counts come from `/api/moderation/hero-usage`, read the first time a hero is picked. The game's bosses are lights too
(hexagons; the Bosses box puts them away): the nine loot bosses, the five elemental bosses and the four dungeon keepers
are listed in `sectmap.js` by the ids the game counts their fights under, with a race read off the name until the
Roadmap files one, and any other boss in the Vault's Bosses tab joins them. A boss picked shows the fights against it
(won, turns to win, by mode) and the heroes brought to them, with lines to the eight most used. The chips over the map
(element, role, line, stars) leave only matching heroes lit and list them in the side panel, and "Size by usage" makes
a hero's light as big as it is fielded often instead of by its stars. It reads `/api/state`, `/api/roadmap` and `/api/log` at the start, and writes nothing. `mobile-e2e.mjs` opens it, but that test is run by hand.

## Sects (`ahsvault/sects.js`, the Sheet's Sects tab)

Every sect (from the heroes, and the game's own list) with its name, colour,
theme, lore and team bonuses. A bonus tier is: how many of the sect must be
fielded (2 to 7), a name, an effect and its amounts a and b (the numbers in the
effect's text). The effects are the ones the game's engine knows: the Unity
sync sends that catalog, with the game's own tiers, to `PUT
/export/sect-catalog` (kept in KV), and the tab starts every sect from them.
A new kind of effect needs code in the game first (`Rules/Combat/Sects.cs`).

Saving a sect writes one row (Sect · Name · Theme · Lore · Color · Tiers JSON ·
Updated By · Updated). The export carries every saved sect (without who saved
it); the next Sync from Vault writes them to the game's
`Content/Data/sects.json`, where a sect saved here replaces the game's
default tiers. They reach players with the next build and server deploy.

## Skills rubric (`ahsvault/rubric.js`, the Sheet's Attributes tab)

The Skills tab scores hero kits so every hero lands near a target set by its
star level, while any single skill can still be unusual.

- **Where the weights come from:** the web game's archetype balance sheet
  (`ahsummoners/docs/balance-sheet.html`), and nothing else. Its rules:
  - Everything is counted in one currency.
  - Heals are priced per output type.
  - Buffs get assist credit.
  - Action-bar pushes are capped at 60% of a turn.
  - Poison is damage.
  - Boards are full 7 v 7.
- **The unit:** 1 PP (power point) is 1% ATK of damage on one enemy, so an
  ordinary hit is 100 PP.
- **Scoring a kit:**
  1. Each effect is priced as attribute value × targeting weight × how often
     its condition is on × chance to land.
  2. Cooldowns become each skill's share of turns. Every turn the hero uses
     its best ready skill.
  3. Passives are priced per turn, and positionals at 90%.
  4. Power is the kit's value per turn against the yardstick 3★ kit, which is
     Power 100.
- **Star targets:** 1★ 70, 2★ 85, 3★ 100, 4★ 115, 5★ 130, each ±6%.
- **Skill levels:** every kit is scored at level 1 and at max level, and each
  end has its own target. The max-level target is double the level-1 target
  (`K.maxGoal`), so a 5★ aims for 130 and 260. The standard rung size is
  solved per star level so the yardstick kit lands on exactly double.
  - Skill 1 has 5 rungs, skill 2 has 6 and skill 3 has 7. Passives and
    positionals don't level.
  - Skills 2 and 3 end with two −1 cooldown rungs.
  - A chance to land opens at 50% and reaches 100% at max.
  - The standard ladder grows each number by the same share of its level-1
    value a rung (about 19% for 3★ and up, 22.5% for 1–2★). A skill can
    carry its own `levels`, which are checked against these rules.
- **Kit builder** (Skills › Kit builder, `#/skills/builder/<charId>`):
  - Edit skills 1–3, the passive and the positional: effects from the
    library, numbers, targets, conditions, chances, cooldowns and triggers.
  - Two number lines show Power at level 1 and at max level against that
    star level's goals, coloured by part.
  - Each part has an icon tile: click to upload a PNG, JPEG or WebP (under
    5 MB). Icons are art slots `icon_s1`, `icon_s2`, `icon_s3`,
    `icon_passive` and `icon_positional` in the hero's Drive folder
    (`c###_slug_icon_s1.png`), and can be requested on the Tasks board.
  - Resources (mirrors, notes, stacks…) are kept on the kit as
    `resources: [{ id, name, max, gain, loss }]`, gained and lost per turn of
    the hero's. "Gain a resource" and "Lose or spend a resource" effects on
    any part add to those at how often the part fires (skill usage share,
    passive/positional trigger rate) × the effect's condition; `gain`/`loss`
    on the resource are only extra, typed-in flow. A "+% per counted thing"
    rider can count one; it uses the average held (near the cap if it refills as fast as it drains, else
    gain ÷ loss of the cap, × 0.85).
  - The positional needs a role, which is also its name: Front Row Tank,
    Front Row Damage, Front Row Support, Center Damage, Center Support,
    Back Row Damage or Back Row Support (`positional.role`, with
    `position` front/center/back). A new kit starts from the hero's class.
    Without a role it isn't scored (flagged, but the kit can still be
    saved); in a row other than the class's it counts at 50% instead of 90%.
  - Positional icons fill in by role: a hero's own upload, else the role's
    default shipped in `ahsvault/roles/<role>.png` (front-support,
    front-damage, center-damage, center-support, back-damage, back-support), else the
    icon of any other hero with the same role who uploaded one. To add a
    role default, drop `<role>.png` in that folder and list it in
    `ROLE_ICONS` in rubric.js.
  - Kits save at any stage. Saving over a kit last saved by the other
    person, or saved since you opened it, asks first.
  - `/api/state` includes the saved kits. Character cards show a Kit box
    (a kit is saved) and a Balanced box (in band at level 1 and at max by
    the current rubric). The character page shows the kit as players would
    see it: icon, name, cooldown and level, and each effect in words, at
    level 1 or max.
  - A passive or positional effect's "When" can be an event (Caster is hit,
    An ally falls, Caster deals damage…): that effect fires on its own at
    the event's rate, whatever the part's "Fires" says. So one passive can
    gain a mirror each turn and lose one each time it's hit.
  - Each skill has an Upgrades panel. Standard shows the rubric's ladder
    level by level. Customize copies it into the skill's own `levels`, where
    every level is a list of changes: grow a number, raise a chance, or
    −1 cooldown. Levels can be added or removed, and an effect can be set to
    unlock at a level (`from`). The PP of the skill at every level is shown.
  - Saving writes one row per hero to the Sheet's Kits tab:
    `Character ID · Character · Stars · Kit (JSON) · Power L1 · Power Max ·
    Rubric · Updated By · Updated`.
  - **Battle effects** (each skill card): how the skill looks in a fight — its delivery (melee, projectile, beam,
    at the target, allies, self), wind-up, shot shape and trail, impact, size, colours, screen shake or tint. Looks
    only, saved apart from the kit (its own Save effects button) to the Sheet's Fx tab: `Character ID · Character ·
    Fx (JSON by skill slot) · Updated By · Updated`. "Default" leaves a choice to the game (the Unity repo's
    docs/SKILL-VFX.md). A skill can also name drawn sheets for its cast, shot and impact, from `ahsvault/fx-sheets.json` (the sheets the game has; written by the Unity repo's Tools/import-pvfx.mjs). The Unity export carries them as `fx`.
- **Hero-specific mechanics:** most break into library pieces (a trigger, a
  condition and generic effects). Only what's left over gets its own weight:
  propose it on the Skills page, naming the hero, and it's priced like any
  other custom attribute.
  - 1★ heroes field skill 1 only, 2★ skills 1–2, and 3★ and up all three.
  - Skill 2 has a 2–4 turn cooldown and skill 3 a 4–7 turn cooldown.
- **Tuning:** every tunable (the `K` table, `SHELF`, targeting, conditions,
  triggers) sits at the top of `rubric.js`. Bump `VERSION` when weights change.
- **New attributes:**
  - Anyone can propose one on Skills › Proposals. It lands on the Attributes
    tab: `ID · Name · Category · Description · Example · Proposed By ·
    Proposed · Updated By · Updated · Withdrawn · Hero`.
  - It can't be used in a kit until it has been priced and added to
    `ATTRIBUTES` in `rubric.js`, with `source: "custom"`,
    `proposal: "<id>"` and a `rationale`.
  - The page then shows the proposal as "in the library" with its price.

## Unity export (`/export/*`)

The Unity project's editor "Sync from Vault" reads everything through two
read-only endpoints, with a key instead of a Google sign-in:

- `GET /export/manifest`: characters, kits, scenes, lines and every vault
  file (id, hero, slot, kind, name, modified time, spritesheet frame meta).
- `GET /export/files/<fileId>`: one file's bytes.

Both need the header `X-Export-Key`. They answer 404 until the Worker has a
`UNITY_EXPORT_KEY` secret (any random string of 24+ characters; Workers >
this worker > Settings > Variables and Secrets > Add, type Secret). The same
key goes into the Unity sync window, which keeps it in the editor's local
preferences, never in the repo. To cut Unity off, delete or change the
secret.

## Storymap (`storymap.json`)

The Storymap tab is a whiteboard for the narrative. Stage cards and character
bubbles are generated from the Scenes and Lines tabs and drawn solid.
Everything people add on top is saved as `AH Summoners/storymap.json`:

```jsonc
{
  "format": "ahsvault-storymap", "version": 1,
  "items": {
    "stage:1-1":      { "type": "stage", "x": 0, "y": 0 },                          // a card someone moved
    "edge:…":         { "type": "edge", "from": { "node": "char:1-1:c001" }, "to": { "node": "stage:1-2" },
                        "label": "hunts", "color": "ink", "head": "end", "dash": false, "bend": 0 },
    "note:…":         { "type": "note", "x": 0, "y": 0, "w": 200, "h": 140, "color": "yellow", "text": "…" },
    "rect:… / ellipse:… / diamond:… / text:… / area:… / pen:… / pin:…": { … }   // sketch layer, comment pins
  },
  "comments": { "cm:…": { "target": "stage:1-1", "text": "…", "by": "…", "at": "…" } }
}
```

- **Node ids:** `stage:<stage>` is a stage card. `char:<stage>:<character id>`
  is a character's bubble at that stage. A speaker who isn't in Characters
  gets `n-<name>` in place of the character id. Arrows point at these ids, so
  for Unity, "arrows between `char:*` nodes" is the cross-stage
  character-relationship graph.
- **Saving:** each item carries `u` (when it was saved) and `by` (who saved
  it). Saves send only the changed items, and the newest save of each item
  wins, so two people can edit at once. A deleted item stays as
  `"del": true` for 60 days, then disappears from the file.
- **Opacity:** sketch items (shapes, pen, text, areas, and arrows that touch
  them or end in empty space) are drawn at 50%. Stages, bubbles, arrows
  between them, notes and comments are drawn solid.

## Set up (once, about 20 minutes)

Do steps 1-3 signed in to Google as the vault's owner account.

### 1. Google Cloud project

1. <https://console.cloud.google.com/> > project picker > **New project**,
   named `AH Vault`.
2. **APIs & Services > Library**: enable **Google Drive API** and **Google
   Sheets API**.
3. **APIs & Services > OAuth consent screen** (Google Auth Platform):
   - App name `AH Vault`, user support email = the owner account. Audience:
     **External**. Contact email: the same.
   - **Data access > Add or remove scopes**: tick `.../auth/drive.file`,
     `openid` and `.../auth/userinfo.email`. Save.
   - **Audience > Publish app** (status **In production**). This is
     needed: while the app is in *Testing*, Google expires the Worker's
     access every 7 days. `drive.file` is a non-sensitive scope, so
     publishing needs no review. Don't upload a logo, because a logo is what
     triggers a review.
4. **Clients (Credentials) > Create client > OAuth client ID**, type
   **Web application**, name `AH Vault`:
   - **Authorized JavaScript origins**: `https://pere.games`
   - **Authorized redirect URIs**: `https://<worker address>/oauth/callback`
     (fill in once you have the Worker address from step 2, e.g.
     `https://ahsvault.perecatgenova.workers.dev/oauth/callback`)
   - Create, then copy the **Client ID** and **Client secret**.

### 2. Cloudflare Worker

Use the same Cloudflare account as the play counter.

1. **Storage & Databases > KV > Create a namespace** named `ahsvault`.
2. **Compute (Workers) > Create > Create Worker**, name it `ahsvault`, then
   **Deploy** and **Edit code**. Replace everything with `worker.js` from this
   folder and **Deploy** again. Note the address
   (`https://ahsvault.<you>.workers.dev`) and put it into the redirect URI
   in step 1.4.
3. The worker's **Settings**:
   - **Bindings > Add > KV namespace**: variable name `VAULT`, namespace
     `ahsvault`.
   - **Variables and Secrets > Add**:

     | Name | Type | Value |
     |---|---|---|
     | `GOOGLE_CLIENT_ID` | Text | the Client ID |
     | `GOOGLE_CLIENT_SECRET` | **Secret** | the Client secret |
     | `SESSION_SECRET` | **Secret** | a long random string (a password manager can make one) |
     | `OWNER_EMAIL` | Text | the vault's Google account |
     | `ALLOWED_EMAILS` | Text | owner and friend, comma-separated |

4. Open `https://<worker address>/`. It should say *Google account NOT
   connected*.

### 3. Connect the Drive (owner only)

Open `https://<worker address>/setup` and sign in as the owner account.
Google will say *Google hasn't verified this app*: click **Advanced > Go to AH
Vault** (it's your own app), then allow Drive access. The page that comes back
links to the new **AH Summoners** folder and Sheet.

### 4. Point the page at the Worker

In this repo, edit `ahsvault/config.js`:

```js
api: "https://ahsvault.<you>.workers.dev",
googleClientId: "<the Client ID>",
```

Push. Then open `https://pere.games/ahsvault/` and sign in.

## Updating the Worker

**Automatic:** pushing a change to `worker.js` on `main` runs the **AH Vault
Worker** workflow (`.github/workflows/ahsvault-worker.yml`): the Worker
tests, then `deploy.mjs`, which uploads the code only (the KV binding,
variables, secrets and settings stay as set in the dashboard) and waits for
the front page to show the new `BUILD`. It can also be run by hand from the
Actions tab. It needs two repo secrets:

- `CLOUDFLARE_API_TOKEN`: a Cloudflare API token from the **Edit Cloudflare
  Workers** template (Account › Workers Scripts › Edit).
- `CLOUDFLARE_ACCOUNT_ID`: the account the `ahsvault` Worker is in.

**By hand** (if the workflow can't): paste the new `worker.js` over the old
one in the Cloudflare editor and click **Deploy**. Two things avoid stale
copies:

- **Copy from a commit-pinned link,** not the `main` one. GitHub caches
  `main` raw files for up to 5 minutes, so you can paste an old version
  without noticing:
  `https://raw.githubusercontent.com/Catgenova/Catgenova.github.io/<commit>/_source/ahsvault-worker/worker.js`
- **Check the build afterwards.** Open the Worker's address: its front page
  shows `build …` and the art slots it accepts. `BUILD` at the top of
  `worker.js` changes with every Worker update.

## Day to day

- **Adding or removing a person:** edit `ALLOWED_EMAILS`. Removing someone
  locks them out on their next request.
- **Signing everyone out:** change `SESSION_SECRET`. Sessions otherwise last
  30 days.
- **"Google revoked the vault's access":** the owner opens `/setup` again.
  It reuses the existing folder and Sheet.
- **The folder or Sheet was deleted in Drive:** restore it from the Drive
  trash. If it's gone for good, delete the `cfg` key in the KV namespace and
  open `/setup` again to build fresh ones.
- **Limits:** the free Workers plan allows 100 MB per upload, far beyond a
  spritesheet. Storage counts against the owner's 15 GB.

## Testing locally

`test/e2e.mjs` (plus `storymap-e2e.mjs`, `tasks-e2e.mjs`, `chat-log-e2e.mjs`, `skills-e2e.mjs`, `mobile-e2e.mjs` (every page at phone size: nothing may scroll sideways), `bosses-e2e.mjs`, and the browserless `columns-migration.mjs`, `export.mjs` and `bosses.mjs`) runs the Worker and the page against a fake Google
(`test/mock-google.mjs`) in headless Chromium. It covers setup, sign-in
refusals, characters, spritesheet upload, renames and narration:

```bash
NODE_PATH=$(npm root -g) node _source/ahsvault-worker/test/e2e.mjs path/to/sheet.png [screenshot-dir]
```

## Roadmap

The Roadmap tab (`ahsvault/roadmap.js`) shows how far the game is toward launch: one progress bar over every goal,
with benchmarks at 25, 50, 75 and 100% (pre-alpha, alpha, beta, launch), then the goals to tick. Heroes: a subsection
a race, a row a sect (from the Characters tab), with Design (at least one idle), Kit, Balance, Battle Art and
Portraits. Narration: ten chapters of twelve battles. Production: the Play Store's steps and its 25 tester slots.
Every goal weighs the same. Loot Bosses (after Heroes): a row a boss from the Bosses tab with the same five marks, filed under a race, and an Empty row (counted, not tickable) for each race with no boss; a race's missing elements under Heroes are Empty rows too. Elemental, Dungeon, World and Guild Bosses: five Empty rows each. UI: a row a Unity scene (the list is in roadmap.js) with Background, Wireframe and Buttons. MC (after Heroes): the MC tab's portraits by number (m-001 to m-008 the starters, twelve more owed; a number not made yet is an Empty row), each with Condition, Design, Battle Art and Portraits. Events: Winter, New Year's, Valentines, Spring, Summer, Fall and Halloween, each with Boss, Currency and Store. Economy: the Event, Gem and Cash stores, each with Content, Balance and Cost. The ticks are made by hand; nothing is worked out from the vault's art or kits.

The Worker keeps the ticks in `roadmap.json` in the vault's Drive folder (`GET`/`PUT /api/roadmap`): which goal keys
are ticked, by whose name and when, and the race each sect is filed under. The vault has no race field, so sects the
web game never had start under "No race yet" and are filed from the page. Test: `test/roadmap-e2e.mjs`.

## Finances

The Finances tab (`ahsvault/finances.js`, `financesRoute`) is the owner's only: the account in `OWNER_EMAIL`, plus any in the optional `FINANCE_EMAILS` variable (comma separated). Expenses live on the Sheet's Finances tab, one row each: paid once on a date, or every month on a day of the month (the page tallies a subscription's charges from its first day to today or its last day). A removed row stays on the Sheet with its Deleted column stamped. Income is the game's purchases, read through its moderation function (`purchases`), with no player in them. Nothing on this tab is written to the Sitelog. Test: `test/finances-e2e.mjs`.
