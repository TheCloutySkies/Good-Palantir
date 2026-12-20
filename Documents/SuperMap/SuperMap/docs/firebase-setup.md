# Firebase setup — exact steps

Project: **good-palantir** · Owner account: **lonnie034@gmail.com** · Console: https://console.firebase.google.com/project/good-palantir/overview

Everything below is done once, in this order. Steps 1–3 happen in the Firebase console, 4–5 on this Mac, 6–8 in GitHub, Vercel and App Check, and step 9 sets the billing alerts.

---

## 1. Turn on the three sign-in methods

Console → **Authentication** → **Get started** (first time only) → **Sign-in method** tab.

| Provider | What to do | Value |
| --- | --- | --- |
| **Email/Password** | Enable → Save | leave "Email link (passwordless)" **off** |
| **Google** | Enable → set *Project public-facing name* `Good Palantir`, *Project support email* `lonnie034@gmail.com` → Save | the OAuth client is created for you |
| **Anonymous** | Enable → Save | needed for "continue without an account" |

Then **Authentication** → **Settings** tab → **Authorized domains** → **Add domain**, and add your live site's host:

- `good-palantir.vercel.app` (or your custom domain, if you have one)

`localhost` and `good-palantir.firebaseapp.com` are already there. Without this, Google sign-in on Vercel fails with `auth/unauthorized-domain`.

> The `"auth"` block in `firebase.json` is a written record only — the CLI ignores it. The console is the only place these providers are switched on.

## 2. Turn on Storage

Console → **Build** → **Storage** → **Get started**.

- Rules: **Start in production mode** (the real rules ship from `storage.rules` in step 5).
- Location: **pick the same region your Firestore uses** (Firestore → Database → the region shown at the top). This cannot be changed later — a bucket in the wrong region cannot be moved, only deleted and made again.

When it finishes, the **Files** tab shows the bucket name at the top. It is one of:

- `good-palantir.firebasestorage.app` — projects created after 30 Oct 2024 (this project, already enabled)
- `good-palantir.appspot.com` — older projects

This bucket sits in `us-east1` and gets the `firebasestorage.app` no-cost allotment: **5 GB-months stored, 5,000 upload operations and 50,000 download operations a month, 100 GB downloaded a month** (deletes are free; listing objects counts as a Class A upload operation). Write the bucket name down exactly. That string is `VITE_FIREBASE_STORAGE_BUCKET` in step 6 and nowhere else is it written with `gs://`.

## 3. Copy the web app config

Console → **Project settings** (gear, top left) → **General** → *Your apps* → the **Web** app (`</>`) → *SDK setup and configuration* → **Config**.

You get six values. They map one-to-one to the six env variables:

| Config key | Env variable |
| --- | --- |
| `apiKey` | `VITE_FIREBASE_API_KEY` |
| `authDomain` | `VITE_FIREBASE_AUTH_DOMAIN` (`good-palantir.firebaseapp.com`) |
| `projectId` | `VITE_FIREBASE_PROJECT_ID` (`good-palantir`) |
| `storageBucket` | `VITE_FIREBASE_STORAGE_BUCKET` (the bucket name from step 2) |
| `messagingSenderId` | `VITE_FIREBASE_MESSAGING_SENDER_ID` |
| `appId` | `VITE_FIREBASE_APP_ID` (`1:…:web:…`) |

If there is no Web app yet: **Add app** → Web → nickname `SuperMap` → **Register app**, then copy the config.

## 4. Log the CLI in (on this Mac)

From `Documents/SuperMap/SuperMap` (the folder holding `firebase.json`):

```bash
cd "/Users/cloutyskies/CloutyKey/SuperMap/Documents/SuperMap/SuperMap"
npx firebase-tools@latest login          # opens the browser, sign in as lonnie034@gmail.com
npx firebase-tools@latest use good-palantir
```

`.firebaserc` already points at `good-palantir`, so `use` is only a confirmation.

## 5. Deploy the rules and indexes

Storage is enabled and the bucket from step 2 exists, so Storage rules deploy now too.

```bash
cd "/Users/cloutyskies/CloutyKey/SuperMap/Documents/SuperMap/SuperMap"
npx firebase-tools@latest deploy --only firestore:rules,firestore:indexes,storage
```

What that publishes:

- `firestore.rules` — chat messages may carry `media` or `item` with no `body`; attachments may live up to **90 days**; `typing`, `secure_drops`, `admin_actions`, `audit`, `config/storageBudget` (signed-in read, verified owner write only) and `config/storageUsage` (bounded client counters) go live; profile media paths/sizes are recorded; `profileFields` keeps email and vault hashes out of the public profile document.
- `firestore.indexes.json` — the `conversations` index (`memberUids` array-contains + `updatedAtMs` desc) and the `photos` collection-group index (`createdAtMs` asc/desc) for the 90-day sweep. Building takes a few minutes; **Firestore → Indexes** shows *Building*, then *Enabled*.
- `storage.rules` — `chat_media/{conversationId}/{file}` readable by signed-in accounts that know the path and deletable by the stamped members: images **1.2 MB**, voice **512 KB**, other files **2 MB**. `profile_media/{uid}/{folder}/{file}`: avatars **250 KB**, album photos **1.2 MB**. `secure_drops/{id}`: public-read ciphertext, signed-in create, **5 MB + 64 bytes**, never client-deleted (the sweeper removes expired drops). `vault_backup/{uid}/{file}`: owner-only, **256 KB**.

Expected output ends with `Deploy complete!`.

## 6. Put the six values in Vercel

Vercel → your frontend project → **Settings** → **Environment Variables** → add each of the six `VITE_FIREBASE_*` names from step 3, with the exact value copied from the config, ticked for **Production** and **Preview**.

Also add `VITE_FIREBASE_APP_CHECK_RECAPTCHA_SITE_KEY` from step 8 below once App Check is registered. Then **Deployments** → the latest → **⋯** → **Redeploy** (an env change is only read by a new build; the running site keeps the old values).

`VITE_*` values are compiled into the browser bundle — that is fine for the six above (they are public identifiers, not secrets) and `VITE_FIREBASE_STORAGE_BUCKET` must be there or the Photo button stays disabled by design. Optionally set `VITE_PUBLIC_WEB_URL` if the site uses a custom domain, so secure-drop links created on the iPhone point at it.

## 7. Service account for the GitHub Actions workers

Console → **Project settings** → **Service accounts** → **Generate new private key** → **Generate key**. A `.json` file downloads once — it is a secret.

GitHub → `TheCloutySkies/SuperMap` → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**:

| Name | Value |
| --- | --- |
| `FIREBASE_SERVICE_ACCOUNT` | the whole downloaded JSON, on one line (open the file, copy everything) |
| `FIREBASE_PROJECT_ID` | `good-palantir` |

Never put that JSON in Vercel, in a `VITE_*` variable, or in the repository. If the key is ever exposed, delete it in the console (**Service accounts** → the key → delete) and generate a new one.

## 8. App Check (monitor mode first)

App Check proves requests come from this web app and this iPhone app. It is free on the Spark/Blaze no-cost limits.

1. Console → **App Check** → **Apps** → choose the **Web** app → **reCAPTCHA v3** → **Register**.
   Console → **reCAPTCHA admin** (for `good-palantir`) gives the **site key** (not the secret key).
   Add it to Vercel as `VITE_FIREBASE_APP_CHECK_RECAPTCHA_SITE_KEY` and redeploy.
2. Console → **App Check** → **Apps** → choose the **iOS** app (`org.cloutyskies.goodpalantir`) → **App Attest** → **Register**.
   In Xcode, open `ios/App/App.xcodeproj` → target **App** → **Signing & Capabilities** → add **App Attest** if it is not already listed.
3. Simulator/debug builds use Firebase's debug provider (`@capacitor-firebase/app-check`): set `VITE_FIREBASE_APP_CHECK_DEBUG_TOKEN=true` in the build environment (or `1`), run the app, and copy the debug token the plugin prints in the Xcode console. Register it in Console → **App Check** → **Apps** → **Manage debug tokens**. Use App Attest for release builds (leave the debug variable unset).
4. Leave enforcement **off** while testing. Open Settings → **Storage** in the web app and on the iPhone: App Check should say ready/monitor. Send a few uploads from both. Then Console → **App Check** → **APIs** → **Cloud Storage for Firebase** → **Enforce**. Watch Settings → Storage and Console → App Check metrics; if requests start failing, switch enforcement back to monitor while fixing the provider.

App Check does not affect local dev without `VITE_FIREBASE_APP_CHECK_RECAPTCHA_SITE_KEY`: the settings screen reports App Check as not configured.

## 9. Hard storage budget and alerts

The app stays well below the free Storage limits on purpose:

| Limit | Firebase free tier | App hard cap |
| --- | --- | --- |
| Uploads per month | 5,000 | **2,500** |
| Uploads per day | — | **80** |
| Stored data | 5 GB-months | **3.5 GiB** |

- Every upload (chat photo/file/voice, avatar, album photo, secure drop, vault backup) reserves one upload and its bytes in `config/storageUsage` (Firestore transaction) before the file leaves the device. Failed uploads refund automatically; deletes release stored bytes.
- At a limit, uploads pause for everyone except the owner (`lonnie034@gmail.com`), whose uploads still count. The owner can also flip **Pause uploads (owner)** in Settings → **Storage**, which pauses everyone including the owner.
- Photos are compressed before upload (avatars 512 px / ~120 KB, chat and album photos 1600 px / ~600 KB, voice 32 kbps / max 30 s, files max 2 MB).
- Chat attachments and album photos disappear after **90 days**; the hourly `firebase-sweeper` GitHub Action deletes expired media and secure drops directly by path without listing the bucket. The sweeper runs hourly (`0 * * * *`) and uses the same secrets from step 7.
- The weekly `firebase-storage-audit` GitHub Action (Mondays 09:00 UTC) lists the bucket once, counts Auth users and Firestore documents, cleans bounded orphan objects, updates `config/storageUsage.storedBytes`, and flips `auditPause` at **80%** of any budget limit. Its report is shown in Settings → **Storage**.

### Billing budget alerts (manual, do this once)

`gcloud` is not required. In the Google Cloud console:

1. Open **Billing → Budgets & alerts → Create budget** for the billing account attached to `good-palantir`.
2. Scope: project `good-palantir`. Amount: **Specified amount = $1** (the app should cost $0 inside the free tier; $1 is the tripwire).
3. Actions: enable **Email alerts to billing admins and users** and add **lonnie034@gmail.com**; set alert thresholds at **1% ($0.01)** and **100% ($1)**.
4. Save. Any real charge triggers emails at one cent and one dollar, long before a large bill.

## 10. Optional backstop: Firestore TTL

Console → **Firestore Database** → **TTL** tab → **Create policy**, twice:

| Collection group | Timestamp field |
| --- | --- |
| `secure_drops` | `expiresAt` |
| `messages` | `expiresAt` |

TTL deletes **documents**, never Storage objects — the GitHub sweeper is what removes the photos and drops themselves.

## 11. Check it works

1. **Owner gate** — sign in on the site with Google as `lonnie034@gmail.com`, open the account dock → **Settings**: *Owner tools* (`ModerationPanel`) is visible. Sign in with another account: it is not.
2. **Storage connected** — in a chat, the **Photo** button is enabled (not greyed with "Photos need the live account database").
3. **A photo travels** — two browsers, two accounts, same chat: attach an image → both show it; **Storage → Files** shows `chat_media/<conversationId>/<messageId>`.
4. **Rules say no** — a third account signed in to the app, in the browser console:
   ```js
   const { getStorage, ref, getBytes } = await import('/node_modules/.vite/deps/firebase_storage.js')
   await getBytes(ref(getStorage(), 'chat_media/<conversationId>/<messageId>'))
   ```
   It rejects with `storage/unauthorized`. The same path with one of the two members does not.
5. **Countdown** — send a message with **This message → 30 seconds**: both panes count `0:30 → 0:00` and the row disappears on both, and the dock badge drops by one. A chat attachment with the timer off uses the 90-day default.
6. **Budget** — Settings → **Storage** shows the upload counters, stored bytes and next reset. Uploading increments the count by one. As the owner, pause uploads: the photo/file/voice controls disable for other accounts and for you, and Resume turns them back on.
7. **Secure drop** — Tools → **Secure Drop**: create one, open its link in a private window (no sign-in needed), decrypt and download it. The Firestore document and Storage object are removed by the hourly sweeper after expiry.
8. **Vault backup** — set a vault passcode, add a saved item, Vault → **Backup now**, change the vault, then **Restore** with the passcode; the items come back from the encrypted `vault_backup/<uid>/backup.json` file.
9. **Audit** — GitHub → **Actions** → **Firebase storage audit** → **Run workflow**; within a minute Settings → **Storage** shows the report and the audit pause state is Off unless a limit is at 80%.

## If something fails

| Message | Cause | Fix |
| --- | --- | --- |
| `auth/unauthorized-domain` | the site's host is not authorised | step 1 → Authorized domains → add the host |
| `auth/operation-not-allowed` | provider off | step 1 → enable that provider |
| Photo button disabled | no `VITE_FIREBASE_STORAGE_BUCKET` at build time | step 6, then redeploy |
| `storage/unauthorized` on upload | the object has no `memberA`/`memberB` metadata, or the wrong bucket | check `chatMedia.js` uploads with both uids; check the bucket name |
| `Cloud Storage has not been set up` on deploy | step 2 not finished | enable Storage, deploy again |
| `Missing or insufficient permissions` on messages | old Firestore rules still live | step 5 (`--only firestore:rules`) |
| Owner tools missing for the owner | the account's email is not verified | verify that Google account's email; rules need `email_verified == true` |
| Index error on opening a chat | the conversation index is still building | wait for **Firestore → Indexes** to say *Enabled* |
| "This month's upload limit is reached" | app budget hit | wait for the first of next month (UTC), or as owner `lonnie034@gmail.com` check Settings → Storage and click Resume if the manual switch is on |
| "Uploads are paused by the owner" | owner paused everyone | Settings → Storage → Resume uploads (owner only) |
| Secure drop link says it expired or does not exist | the drop passed its expiry or the sweeper removed it | create a new drop |
| `storage/unauthorized` after enforcing App Check | the web or iPhone App Check provider is not registered or the debug token is missing | keep enforcement in monitor mode, register the site key / App Attest / debug token, then enforce again |
| `PERMISSION_DENIED` on `config/storageBudget` or `storageUsage` | old Firestore rules are live | run step 5 again |

## 12. PPN, encrypted messages and push notifications (all free)

Everything in this section stays inside the free allowances: no Cloud Functions,
no phone SMS, no paid tier. Push is sent by the existing Render API, and the
new PPN collections are counted by the weekly storage audit.

### Deploy the new rules (already part of step 5)

```powershell
firebase deploy --only firestore:rules,storage:rules --project good-palantir
```

The rules cover `ppn_polls`, `ppn_events`, `users/{uid}/notifications`,
`users/{uid}/devices`, the E2EE profile fields (`e2eePublicKey`, `e2eeKeyId`),
the bounded `e2ee` message envelope, per-account `pinned`/`muted` maps, and the
octet-stream encrypted attachment allowance in Storage. No new composite index
is needed: every new query orders by one field.

### End-to-end encryption

1. Nothing to turn on. A real account gets an ECDH P-256 identity key on first
   sign-in; the public half is written to `users/{uid}.e2eePublicKey`.
2. On the phone or in a browser, open **Settings → Message encryption** (the
   account workspace Settings tab), enter the vault passcode and press
   **Back up key**. The private key is encrypted with PBKDF2 + AES-GCM and kept
   in the owner-only `users/{uid}/private/profile` document.
3. On a new phone, sign in, open the same panel, enter the passcode and press
   **Restore key**. Until it is restored, older encrypted messages read
   “Encrypted message · encrypted for another key”.
4. Public rooms and existing messages stay plaintext. Direct messages and
   private groups encrypt the body when every member has a published key; if a
   member has no key yet the chat falls back to plaintext so nobody is left
   with a message they cannot open.

### Push notifications (FCM)

1. **Firebase Console → Project settings → Cloud Messaging**: for the web,
   copy the **Web configuration → VAPID key pair** and set
   `VITE_FIREBASE_VAPID_KEY` in Vercel (and in `.env` for local builds).
2. **iOS**: in Xcode, select the App target → **Signing & Capabilities** →
   add **Push Notifications**. In the Apple Developer portal, create an **APNs
   Authentication Key** (free with the Apple Developer account) and upload it
   to **Firebase Console → Project settings → Cloud Messaging → Apple app
   configuration** with the Key ID and Team ID. Keep Background Modes →
   **Remote notifications** on.
3. **Render**: on the `situational-awareness-api` service add
   `FIREBASE_SERVICE_ACCOUNT` with the JSON of a Firebase service account key
   (Project settings → Service accounts → Generate new private key; the key can
   be the JSON itself or base64 of it). It is used only to verify the
   conversation/mute state and send FCM HTTP v1 messages; it never reaches the
   browser. Deploy the Render service and the Vercel front end.
4. In the app, open **Settings → Notifications** and flip **Turn notifications
   on**. This is the only place permission is asked; the first launch never
   prompts. Up to five devices are kept per account.
5. Threat alerts use the free FCM topic `threat-alerts`; the iPhone subscribes
   when notifications are turned on. Send one from the Render API only when the
   threat level changes (the client calls
   `POST /api/push/notify` with `{ "type": "threat", "title": …, "body": … }`).

### Check it works

1. **Tools count** — iPhone → Tools/Resources shows the tool count and link
   groups (not `0 tools · 0 link groups`), search filters them, Media Forensics
   opens, and Secure Drop still works.
2. **All Screens** — the raised center button shows the GP-in-front-of-an-eye
   mark and blinks occasionally; tapping it flows the frosted grid out of the
   button. Edit → reorder/hide/“Add to bar”, reload: the layout persists.
3. **Bottom bar** — side tabs change from the grid or Settings → Customize →
   Bottom tabs; the center All Screens button stays fixed.
4. **Messages** — left swipe a chat reveals Mute / Archive / Delete, right swipe
   pins it, long press opens the same menu; every action shows Undo for five
   seconds. A muted chat no longer counts in the badge.
5. **Profile** — PPN Profile tab, Settings → Profile and Settings → Social
   profile editor edit the same fields; the old read-only card is hidden while
   editing; Save shows “Saving…” and photo upload shows “Uploading…”.
6. **Settings Done** — Done on a Settings subpage returns to the Settings list;
   Done on the main Settings screen returns to the screen you came from.
7. **Polls, events, mentions** — post a poll (2–4 options), vote from a second
   account, RSVP an event, mention a pal with `@handle`: Alerts shows the
   mention, the poll and the event.
8. **Encrypted message** — two accounts in a DM: the message body in Firestore
   is `Encrypted message` with an `e2ee` envelope; the other account reads the
   text after a moment. A public room stays plaintext.
9. **Waiting lines** — the iPhone Home threat card, web Home threat panel and
   GPN news lead rotate the seven supplied lines about every 3 seconds and stay
   still with Reduce Motion.
10. **Aircraft card** — tap a plane: a floating, scrollable, draggable card
    appears over the map with a dashed string to the plane; the map still pans
    and zooms.
11. **Print area** — Maps → Print: the live map sits at the top with the dashed
    print-area box; drag the box (or its corner), pan/zoom the map, and Build
    PDF prints exactly the box.
12. **Button audit** — `npm run test:ios-buttons` reports every SwiftUI button
    and action as mapped to a JS handler; `npm run test:social`, `npm run
    test:e2ee` and `npm run test:rules` pass.
