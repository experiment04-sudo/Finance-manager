# Finance Manager for phones

The same Finance Manager (trackers, splits, paid-back marks, My spending, Excel sheets, reminders, dark mode), rebuilt for phones:

- **Payment detection.** On Android, the app reads your bank SMS and the notifications of the apps you pick (bank apps, wallets), then notifies you: *"Payment detected: Rs 1,500 at FOODPANDA — tap to add it"*. Tapping opens a new expense with the amount, date, place and a guessed category filled in. **Nothing is saved until you check it and tap Save.**
- **Encrypted, on the phone only.** No server, no account, no Firebase. Your data is encrypted with AES-256 and locked by your PIN or passphrase, with fingerprint unlock on Android.
- **Sync by encrypted file** between your phones and PC: send yourself the file (WhatsApp, email, Drive) and open it on the other device. Only your sync password opens it.

| | Android | iPhone |
|---|---|---|
| What you install | `Finance-….apk` from this repo's Releases | The web app, added to the home screen |
| New bank SMS | Detected automatically, with a notification | A Shortcuts automation copies it and notifies you. Open Finance and tap **Paste a bank SMS** |
| Bank / wallet app notifications | Detected from the apps you pick | Not possible: iPhone doesn't let apps read other apps' notifications |
| Past payments | **Find past payments** scans your SMS inbox (last 7/30/90 days) | — |
| Unlock | Fingerprint or PIN | PIN / passphrase |

## Android: install

1. On your phone, open this repo's **Releases** page and download the newest `Finance-….apk`.
2. Open it. Android asks to allow installing from your browser/files app: allow it, then tap **Install**.
3. Open **Finance**, choose a PIN (6+ digits) or a passphrase, and turn on fingerprint unlock if you like.
4. **Settings → Payment detection:**
   - **Notifications → Allow.**
   - **Bank SMS → Turn on** and allow SMS access.
   - **App notifications → Turn on.** Android opens a list: switch on *Finance*. Then **Choose apps to watch** and tick your bank and wallet apps.
   - **Keep detection running → Fix**, then set Finance to *Don't optimise* / *Unrestricted*. Realme, OPPO, Xiaomi and Vivo phones otherwise stop detection to save battery.
   - Optionally, **Find past payments → Last 30 days** to review earlier payments in one go.
5. Make a small test payment. It should appear in the **🔔 Notifications** tab within seconds, and Settings shows *Last notification read: <app>*.

### The Notifications tab
- **Waiting for you:** every detected transaction you haven't answered yet, with **Add expense** / **Not an expense** (or **Friend paid me back** for money received). The bell shows how many are waiting.
- **Not added automatically:** messages from your watched apps (and bank SMS with an amount) that the app read but didn't suggest, with the reason: *money received (turned off)*, *no amount found*, *one-time code*, or *couldn't tell the direction*. If one was a real transaction, tap **It's a payment I made** or **Money I received** to move it up.
- The top line shows what's being watched and the last notification read, so you can tell detection is alive.

**"Restricted setting" / the switch is greyed out?** On Android 13 and newer, apps installed outside the Play Store need one extra step before they may read SMS or notifications. Open **Settings → Apps → Finance** (or tap *Open App info* in the app), tap **⋮** at the top right, then **Allow restricted settings**. Then go back and turn the setting on again.

**Updating:** install the newer APK over the old one. Your data stays. (It only works because every version is signed with the same key; see *Building* below.)

### What the app can and can't see
- **SMS:** new SMS as they arrive, and your inbox when *you* tap *Find past payments*. SMS from plain phone numbers (people, not banks) are skipped by default. One-time codes (OTP) are always ignored.
- **Notifications:** only from the apps you ticked. Android shows an app the notifications that arrive, plus those still in the notification shade. The system's own *Notification history* isn't open to other apps, so notifications you'd already cleared before installing can't be read.
- **Money in** ("Ali sent you PKR 500", credits, refunds) is suggested too, as *Friend paid me back*. Turn off *Also money received* to skip it; it then appears under *Not added automatically*.
- The same payment arriving by SMS **and** from the bank app is marked *maybe a repeat*. One that matches an expense you already added on the same day is marked *maybe already added*.

## iPhone: install

1. In **Safari**, open the web app's link: `https://<your-github-username>.github.io/finance-manager/mobile/www/` (see *Hosting* below).
2. Tap **Share → Add to Home Screen → Add**, and always open it from that icon (its data is separate from Safari's).
3. Choose a PIN or passphrase.
4. Set up the automation once. The steps are also in the app under **Settings → Payment detection**:
   1. **Shortcuts** app → **Automation** → **+** → **Message**.
   2. **Message Contains** → a word your bank uses, e.g. `debited` (make one automation per word if needed: `spent`, `paid`…). Choose **Run Immediately** → **Next**.
   3. **New Blank Automation** → add **Copy to Clipboard** (set to *Shortcut Input → Content*) → add **Show Notification** with the text *Payment detected: open Finance and tap Paste*. Tap **Done**.
5. When a bank SMS arrives you get that notification. Open Finance, tap **📋 Paste a bank SMS**, then **Add expense**.

## Security, in plain words

- **Encryption.** A random 256-bit key encrypts all your data (AES-256-GCM). That key is itself locked by your PIN/passphrase (PBKDF2-SHA256, 600,000 rounds). On Android it's also locked by a fingerprint-only key inside the phone's secure hardware (Android Keystore). Nobody can read the data without unlocking, not even with the phone's files copied off it.
- **Tamper and glitch protection.** Every save is encrypted, written, read back and checked. The app keeps its last 5 saves as encrypted backups (at most one per 20 minutes). If a save is damaged or altered, even by one character, the encryption check fails, the app refuses to use it, and it falls back to the newest good backup and tells you. Files you import are checked record by record, and anything malformed is dropped.
- **Wrong PINs:** after 5 wrong tries the app makes you wait, twice as long each time (up to an hour).
- **Auto-lock** after 1 minute in the background (adjustable). The screen is hidden from screenshots, screen recording and the recent-apps preview.
- **Nothing goes online.** There is no server. The app's security policy (CSP) only lets it load its own files, and it never sends anything out. Android cloud backup is switched off for this app. Your safety net is the **encrypted backup file** (Settings → Backup).
- **Detected payments** waiting for you are kept encrypted too, with a hardware-held key, until the app moves them into your encrypted data.
- Lock-screen notifications only say *"Payment detected"*. Amounts and names show once the phone is unlocked.
- **If you forget your PIN, the data can't be recovered.** That's the price of real encryption. Keep an encrypted backup file and remember its password.

**Honest limits:** a 6-digit PIN is the weakest link if someone copies the app's private files off an unlocked, rooted phone. Use a longer PIN or a passphrase for more safety. A phone with malware that has full control can see whatever is on screen. Keep the phone itself locked and updated.

## Moving from the original web app

In the old app: **Settings → Save backup file** (or **Send sync file**). In this app: **Settings → Backup → Restore from a backup file** (or **Sync → Open sync file** to merge). The app warns you that the old file isn't encrypted. Delete it from wherever you kept it afterwards.

## Building (for whoever maintains the repo)

```bash
cd mobile
npm ci
npm test                    # payment parser checks (JS, and Java when javac is available)
npx cap sync android        # copies www/ into the Android project
cd android && ./gradlew assembleDebug
```

**Release builds** are signed with the key in the GitHub secrets `FM_KEYSTORE_BASE64` (the `.jks` file, base64) and `FM_KEYSTORE_PASSWORD`. To publish a new version:

1. Raise `versionCode` (by 1) and `versionName` in `android/app/build.gradle`. For web-app changes, also raise the number in `www/version.json`, `var APP_VERSION=` in `www/app.js`, and `VERSION = 'fmm-v…'` in `www/sw.js`.
2. Push a tag, e.g. `git tag v1.1 && git push origin v1.1`. The **Android app** workflow builds the signed APK and publishes it under Releases.

**Never lose the signing key.** Keep a copy somewhere safe and private, not in this repo. Without it, future versions can't update the installed app; you'd have to uninstall it (after making a backup) and install fresh.

**Source layout:** `www/` is the app (also served as the iPhone web app). `www/app.js` holds the encryption and lock screen at the top, then the original Finance Manager code, then payment review, sync and settings. The Android-only parts live in `android/app/src/main/java/com/financemanager/mobile/`: `SmsReceiver` and `PayListenerService` detect payments, `PayParser` reads them, `PendingStore` queues them encrypted, `Notifier` shows the notification, and `VaultPlugin`, `PayWatchPlugin` and `FilesPlugin` connect it all to the app.

## Hosting the iPhone web app

Repo **Settings → Pages**: Branch **main**, folder **/ (root)** → **Save**. The app is then at `https://<username>.github.io/finance-manager/mobile/www/`. GitHub only hosts the code. Your data never leaves your phone.
