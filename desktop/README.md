# Finance for Windows

The same app as on your phone, in its own window, with the same encryption and PIN lock. It syncs with the phone through Google Drive.
Payment detection is phone-only. On the computer you add things yourself, review your data, and export to Excel.

## Install
- **Installer:** `Finance-Setup-1.4.0.exe` from the GitHub release. It installs for your user only (no admin) and adds Start-menu and desktop shortcuts.
- **Portable:** `Finance-1.4.0-portable.exe`. No installing: double-click to run. It takes a few seconds to start.

The app isn't code-signed (that costs money each year), so the first time Windows shows *"Windows protected your PC"*. Click **More info → Run anyway**.

## Connect it to your phone
1. Open Finance and choose a PIN for this computer. It can differ from the phone's.
2. **Settings → Sync and backup → Set up Google first.** If you already did steps 1–4 for the phone, only do step 5: create a **Desktop app** client in the same Google Cloud project, then paste its Client ID and Client secret and click **Save**.
3. Click **Connect** and sign in with the same Google account in the browser window that opens.
4. Type the **backup password** you set on the phone. The phone's data appears, and from then on both stay in step.
5. Optional: **Backup file on this computer → Choose folder** keeps an encrypted copy that's rewritten after every change.

## Security
- The page runs sandboxed, with no access to Node or your files. It can call exactly one function, for backup and Drive, and that only accepts a fixed list of requests. Navigation to other sites, pop-ups and all device permissions are blocked.
- Your data is encrypted exactly as on the phone (AES-256-GCM, key locked by your PIN with PBKDF2, 600,000 rounds).
- The Google client secret and sign-in token are encrypted with Windows' own protection (DPAPI), tied to your Windows account. Sign-in uses PKCE, the method Google recommends for desktop apps, with a one-time listener on 127.0.0.1.
- Drive gets only the file encrypted with your backup password, and the app can only see the file it created.
- Electron hardening: Node can't be started through the app, it only loads from its own packaged archive, and developer tools are off.

## Building
```bash
cd desktop
npm ci
npm test                      # sign-in and Drive logic against a simulated Google
npm start                     # run it (copies ../mobile/www in first)
npm run dist                  # Windows installer (on Windows, or on Linux with Wine)
npx electron-builder --win portable --x64   # portable .exe (works from Linux without Wine)
```
On Linux, `xvfb-run -a node test/app-test.js` runs the real app and checks it end to end.
Pushing a tag `v*` builds both Windows files on GitHub (`.github/workflows/windows.yml`) and attaches them to the release next to the Android APK.
