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
                                    Characters  ID · Name · Element · Class · Stars · Sect · Skill 1-3 ·
                                                Positional Passive · Hero Passive · Created By · Updated
                                    Scenes      Stage · Phase (pre/post) · L1 L2 L3 R1 R2 R3 · Comments · Submitted By · Updated
                                    Lines       Stage · Phase · # · Speaker · Text
  Characters/
    c001_tigris/
      c001_tigris_portrait.png
      c001_tigris_idle.png        spritesheet: equal cells, left to right, top to bottom
      c001_tigris_idle.json       frame size, columns, rows, frame count, fps, loop (for Unity)
      … idle1, idle2, skill1, skill2, skill3, death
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

## Importing heroes from the game (`ahsvault/import/`)

**Import heroes** on the Characters page brings in every hero from the
[ahsummoners](https://github.com/Catgenova/ahsummoners) repo. It sets each
hero's name, element, stars and sect, and uploads their idle, idle1, idle2,
skill1, skill2, skill3 and death sheets. It runs in the browser of whoever
clicks it: the sheets come straight from GitHub and go through the same
framing and preview steps as a hand upload. Portraits are left empty.
Re-running is safe. Characters are matched by name, a slot that already has
a sheet is skipped, and an existing character's element, stars or sect is
only filled in if it's empty.

The list it works from, `ahsvault/import/ahsummoners.json`, is generated
from the game's own hero data, so frame counts and speeds match the game.
To refresh it after adding heroes to the game:

```bash
git clone https://github.com/Catgenova/ahsummoners.git /tmp/ahsummoners
```
```bash
AHS_REPO=/tmp/ahsummoners NODE_PATH=$(npm root -g) node _source/ahsvault-import/extract.js /tmp/heroes.json
```
```bash
AHS_REPO=/tmp/ahsummoners python3 _source/ahsvault-import/manifest.py /tmp/heroes.json ahsvault/import/ahsummoners.json
```

The scripts match files to slots by file
name: `<hero>idle1.png` → idle1, `skill1and2` → skill1 and skill2, and so on.
Sheets with no vault slot (ready, buff, idle3, ...) are listed and left out,
and so are bosses and enemies.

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

`test/e2e.mjs` (and `test/storymap-e2e.mjs` for the Storymap) runs the Worker and the page against a fake Google
(`test/mock-google.mjs`) in headless Chromium. It covers setup, sign-in
refusals, characters, spritesheet upload, renames and narration:

```bash
NODE_PATH=$(npm root -g) node _source/ahsvault-worker/test/e2e.mjs path/to/sheet.png [screenshot-dir]
```
