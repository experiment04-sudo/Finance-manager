# Finance for Windows

The same app as on your phone, in its own window, with the same encryption and PIN lock. It shares one Excel file in Google Drive with the phone, so both stay in step.
Payment detection is phone-only. On the computer you add things yourself, review your data, and open the Excel file.

## Get it
- **Microsoft Store** (once published; see below).
- **GitHub:** Actions → *Windows app* → *Run workflow* builds `Finance-Setup-1.8.0.exe` (installer) and `Finance-1.8.0-portable.exe`. Download them from the finished run's *Artifacts*, or from the release when you push a tag like `v1.5`. Outside the Store the app isn't code-signed, so Windows shows *"Windows protected your PC"* the first time: **More info → Run anyway**.

## Connect it to your phone
1. Install **Google Drive for desktop** and sign in with the same Google account as on your phone. Your Drive appears as the **G:** drive.
2. Open Finance and choose a PIN for this computer. It can differ from the phone's.
3. **Settings → Sync and backup → Use an existing file** and pick `Finance.xlsx` on G: (the one your phone made).
4. From then on, when either device changes something it updates the file. When Drive brings down the other device's version, the app merges it straight away.

If the file is open in Excel, Windows locks it. The app waits and tries again every minute, so close Excel when you're done looking.

## Publishing to the Microsoft Store
1. Create a developer account at https://partner.microsoft.com (Partner Center → Apps and games). It's free for individuals.
2. **New product → MSIX or PWA app**, reserve the name **Finance** (or another name if it's taken).
3. In the app's **Product identity** page, copy three values into this repo's *Settings → Secrets and variables → Actions → **Variables***:
   - `MSSTORE_IDENTITY_NAME` = *Package/Identity/Name*
   - `MSSTORE_PUBLISHER` = *Package/Identity/Publisher* (starts with `CN=`)
   - `MSSTORE_PUBLISHER_NAME` = *Package/Properties/PublisherDisplayName*
4. Run **Actions → Windows app → Run workflow**. Download `Finance-1.8.0.appx` from the run's Artifacts.
5. In Partner Center create a **submission**:
   - *Packages:* upload the .appx. The Store signs it, so you don't need a certificate.
   - *Properties:* category Finance. Privacy policy URL: `https://github.com/experiment04-sudo/Finance-manager/blob/main/PRIVACY.md` (the policy needs to be on the branch the URL points to, so merge first).
   - *Store listing:* a description, and at least one screenshot of the app.
   - *Age ratings:* fill in the questionnaire.
   - Then **Submit**. Review usually takes a few days.
6. Because the app runs as a full Windows program (it reads and writes your Excel file), Partner Center asks why it needs **runFullTrust**. Answer: *"Desktop app built with Electron; it reads and writes the Excel file the user picks (for example on their Google Drive for desktop drive)."*

## Security
- The page runs sandboxed, with no access to Node or your files. It can only read and write the one Excel file you picked, through a fixed list of requests. Navigation to other sites, pop-ups and all device permissions are blocked.
- Your data inside the app is encrypted exactly as on the phone (AES-256-GCM, key locked by your PIN with PBKDF2, 600,000 rounds). The Excel file is readable by design.
- Electron hardening: Node can't be started through the app, it only loads from its own packaged archive, and developer tools are off.

## Building
```bash
cd desktop
npm ci
npm test                      # the Excel-file access
npm start                     # run it (copies ../mobile/www in first)
npx electron-builder --win portable --x64   # portable .exe (works from Linux)
```
On Linux, `xvfb-run -a node test/app-test.js` runs the real app end to end, including a file change arriving from the "phone".
The installer and Store package are built on Windows by `.github/workflows/windows.yml`.
