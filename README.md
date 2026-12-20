# Wavly

The AI music editor made for dance studios. Windows app built with Electron and plain HTML, CSS and JavaScript (no frameworks). Everything, including the assistant, runs offline.

```
main.js, preload.js      Electron shell (window, file dialogs, Windows speech for count-ins)
src/                     The app UI and audio engine
  js/dsp.js              Time-stretch, pitch, filters, loudness, effects, sound FX, MP3/WAV export
  js/analysis.js         Beat, BPM and 8-count detection, smart "fit to length" planner
  js/project.js          Tracks, clips, undo history, playback, .wavly project files
  js/ops.js              Every edit (shared by buttons and the assistant)
  js/ai.js               Offline assistant that understands plain-English requests
  js/timeline.js, ui.js, show.js   Timeline, panels, dialogs, tour, help, Show Mode
build/installer.nsi      Windows installer script
website/index.html       Download page (deploy to Vercel)
.github/workflows/release.yml   Builds Wavly-Setup.exe on GitHub when you push a version tag
```

## First release (uses the installer that's already built)

1. Push this folder to GitHub:
   ```
   git init
   git add .
   git commit -m "Wavly 1.0"
   git branch -M main
   git remote add origin https://github.com/cogoods7-ctrl/wavly.git
   git push -u origin main
   ```
2. On GitHub: **Releases → Draft a new release → Choose a tag → type `v1.0.0` → Create new tag**.
3. Drag **Wavly-Setup.exe** into the release's files box and click **Publish release**.
   The file name must stay exactly `Wavly-Setup.exe`, because the website's download button points to
   `https://github.com/cogoods7-ctrl/wavly/releases/latest/download/Wavly-Setup.exe`.

## Future releases (GitHub builds it for you)

1. Bump `"version"` in `package.json` and `VERSION` in `build/installer.nsi`.
2. Commit, then:
   ```
   git tag v1.0.1
   git push origin main --tags
   ```
3. The **Build Windows installer** action builds `Wavly-Setup.exe` on a Windows machine and attaches it to a new release (about 5–8 minutes). The website link always points to the newest release.

## Deploy the website on Vercel

1. vercel.com → **Add New → Project → Import** `cogoods7-ctrl/wavly`.
2. Set **Root Directory** to `website`, Framework Preset **Other**, no build command.
3. Deploy. To use a custom domain, add it under **Settings → Domains**.

## Run it locally

```
npm install
npm start          # opens Wavly
npm run pack       # builds dist/win-unpacked (Windows app folder)
npm run installer  # wraps it into dist/Wavly-Setup.exe (needs NSIS: makensis)
```

## "Windows protected your PC"

New apps without a code-signing certificate show this the first time. Click **More info → Run anyway**.
To remove the warning permanently you'd need a code-signing certificate (from about $70/year), which electron-builder can use to sign the app.
