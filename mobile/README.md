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

### Inbox
- **Waiting for you:** every detected transaction you haven't answered yet. Money out offers **Add expense**. Money in offers **Add as income** or **Friend paid me back**. Either can be ignored with **Ignore**.
- **Reminders:** a transaction you haven't added or ignored is alerted again, by default after 1 hour and then every 6 hours, for up to 3 days, and never between 10 PM and 8 AM (those come at 8 AM). Several at once come as one alert (*3 transactions not added yet*) that opens Inbox. Adding or ignoring it stops its reminders and clears its alert. Change it in **Settings → Payment detection → Reminders**: turn them off, first reminder after 30 min / 1 / 2 / 4 hours, then every 3 / 6 / 12 hours or once a day, stop after 1 / 3 / 7 days, quiet at night on or off, and **Send a test reminder**.
- **Alerts on time:** battery savers can disconnect the notification reader in the background. The app now asks Android to reconnect it as soon as that happens and checks every 15 minutes, and payments found after a reconnect still get an alert. Setting **Keep detection running** is still the best protection.
- **Tapping a payment notification** opens it after you unlock, even if the app had locked in the meantime. A transaction stays in the phone's encrypted queue until the app has saved it, so locking or closing the app can't lose it.
- **Not added automatically:** messages from your watched apps that the app read but didn't suggest, with the reason. You can still add them.
- **Last 7 days:** what was detected, from which app, the name, the amount and what you did (added as expense, added as income, friend paid back, ignored). It keeps **no message text and no account or phone numbers**.

### Money: spending and income
The **Money** tab has **Spending** (your share of expenses, as before) and **Income**: salary and other money you receive, by month and type, with what's left over after your spending. You can also export it to Excel.

**Income per tracker.** Each income can belong to a tracker (pick it under **Tracker** when you add or edit it; with only one tracker it's picked for you). The Income tab can show all trackers or one, with a **By tracker** breakdown, and a tracker's page shows its income this month and in total. The Excel files have a Tracker column for income.

### What the app can and can't see
- **SMS:** new SMS as they arrive, and your inbox when *you* tap *Find past payments*. SMS from plain phone numbers (people, not banks) are skipped by default. One-time codes (OTP) are always ignored.
- **Notifications:** only from the apps you ticked. Android shows an app the notifications that arrive, plus those still in the notification shade. The system's own *Notification history* isn't open to other apps, so notifications you'd already cleared before installing can't be read.
- **Money in** ("Ali sent you PKR 500", credits, refunds) is suggested too, as income or a friend paying you back. Turn off *Money received* to skip it; it then appears under *Not added automatically*.
- **Possible transactions:** if a bank SMS or a watched app's notification looks like money moved but the app can't read all of it (an amount but no direction, or just words like *wallet*, *balance*, *transfer*), you still get an alert: *Possible transaction in easypaisa · Our system detected a transaction but couldn't read all of it*. Tapping it opens Inbox, where it's under **Not added automatically** and you can add it. Offers, ads and one-time codes never alert. Turn it off in **Settings → Payment detection → Possible transactions**.
- **No amount in the message?** If a watched app's notification reads like a payment ("Transaction successful", "Payment to KFC completed", "You have received money from…") but doesn't show the amount, you still get an alert: *Payment detected in easypaisa · Amount not shown. Tap to enter it*. The Inbox card has an amount box, one-tap suggestions from what you paid the same person or shop before, and *Add expense* / *Add as income* when it's unclear which way the money went. Offers and ads ("50% cashback", "win", "limited time") are not suggested.
- **The app reads every part of a notification**, including the small extra lines, and, for wallet apps that draw their own notification layout, the text inside it, so amounts aren't missed.
- **Paired up:** if the wallet app says "payment done" without an amount and your bank's SMS with the amount arrives within 5 minutes (or the other way round), you get one card with the amount filled in, marked *amount from SMS*.
- The same payment arriving by SMS **and** from the bank app is marked *maybe a repeat*. One that matches an expense you already added on the same day is marked *maybe already added*.

## Excel file in Google Drive (phone and computer)

**Settings → Sync and backup → Excel file in Google Drive.**

- **Phone, first time:** tap **Make a new file**. In Android's file screen, tap ☰ (or the folder name), choose **Drive**, pick a folder and tap **Save**. The Google Drive app has to be installed and signed in; it uploads the file. After every change the app updates `Finance.xlsx`.
- **Computer:** install *Google Drive for desktop* (your Drive appears as the G: drive). In the Finance Windows app choose **Use an existing file** and pick `G:\My Drive\…\Finance.xlsx`.
- **What's in it** (open it in Excel or Google Sheets any time):
  - **Day by day** (opens first): for each day, everything that happened (expenses with who shared them, money paid back, settling up, income), then a **Day total** row: what you spent and received that day, and the running totals so far (spent, income, owed to you, you owe, and a column per friend showing how much they owe you). It ends with a *Till today* line and one sentence per friend, e.g. *Ali Khan owes you 400.*
  - **Summary:** this month's income, spending and what's left; owed to you / you owe; each friend's balance.
  - **Expenses:** every expense with date, tracker, description, category, amount, who paid, how it was split, your share, **a share column for each friend**, **a "settled on" date for each friend**, and when it was entered.
  - **Income** and **Paid back** (payments between you and friends, with notes).
  - **Friends:** each friend in each tracker: what they paid for the group, their share, what they paid you back, what you paid them, the balance, plus an all-trackers total.
  - **One sheet per friend:** every transaction with them, oldest first, its effect on the balance and the running balance.
  - **Trackers:** totals per tracker.
- **How both devices stay in step:** before writing, the app reads the file and merges in anything the other device added. New things on both sides are kept, the later edit wins, and deletions carry over. A hidden sheet named `_sync` holds the exact records. Don't edit it; if it's damaged, the app refuses to use the file rather than overwrite it.
- **Edits you make in Excel aren't read back.** The file is for viewing, printing and sharing. Make changes in the app.
- **Not encrypted:** anyone who can open your Google Drive can read the file. Turn on 2-step verification for your Google account. The data inside the app stays encrypted with your PIN.

### Forgot your PIN?
On the lock screen tap **Forgot PIN?** → **Choose the Excel file** and pick it from Drive (opening Drive needs your Google login). Then choose a new PIN and everything comes back from the file. Nothing is deleted until you've confirmed the new PIN, so backing out changes nothing. Anything added after the file was last updated is lost.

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
- **Tamper and glitch protection.** Every save is encrypted, written, read back and checked. The app keeps the previous save, plus up to 5 older encrypted copies at least 20 minutes apart. If a save is damaged or altered, even by one character, the encryption check fails, the app refuses to use it, and it falls back to the newest good backup and tells you. Files you import are checked record by record, and anything malformed is dropped.
- **Wrong PINs:** after 5 wrong tries the app makes you wait, twice as long each time (up to an hour).
- **Auto-lock** after 1 minute in the background (adjustable). The screen is hidden from screenshots, screen recording and the recent-apps preview.
- **Nothing goes online by the app itself.** There is no server and no Google login in the app. The app's security policy (CSP) only lets it load its own files. If you turn on the Excel file, the app writes that one file and the Google Drive app uploads it. That file is readable (see above). Android's own cloud backup stays off for this app.
- **Forgot PIN** works through the Excel file, so the PIN protects the app but not the file. Anyone who can open your Google Drive can read the file. Keep your Google account and your phone's screen lock secure.
- **Detected payments** waiting for you are kept encrypted too, with a hardware-held key, until the app moves them into your encrypted data.
- Lock-screen notifications only say *"Payment detected"*. Amounts and names show once the phone is unlocked.
- **If you forget your PIN:** use *Forgot PIN?* with your Excel file. Without the Excel file (or an encrypted backup file and its password) the data can't be recovered. That's the price of real encryption.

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
