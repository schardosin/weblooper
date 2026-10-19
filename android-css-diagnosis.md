# Chromium 95 compatibility — implementation results

## Outcome

Weblooper's local production build now renders its dark interface in actual Chromium 95.0.4627.0 and current Chromium 156.0.8078.4. The original Tailwind 4 build was first tested in both engines: Chromium 95 downloaded the CSS successfully but lost the body background and flex layout, while current Chromium rendered correctly.

The reported device is Chromium 95.0.4638.79 on Android 10, LAVA STUDIO. The test uses the same engine major, not the identical Android binary; the physical device has not been tested.

## Changes

- Replaced Tailwind 4's Vite plugin with Tailwind 3.4.17, PostCSS and Autoprefixer.
- Set Vite JavaScript and CSS output targets to Chromium 95.
- Preserved existing templates, breakpoints, routes and application logic; added explicit content scanning, the existing 65% opacity utility, and focused URL-input outline rules.
- Kept the dark visual design with Tailwind 3's RGB palette; small shade differences are intentional.
- Added a repeatable raw-CDP browser harness with integrity-checked historical browser provisioning and isolated profiles.

## Verification

Passed `npm ci`, both root and GitHub Pages production builds, and the browser smoke harness for each build in both engines at desktop (1280×900) and touch-tablet (800×1280) sizes: eight passing browser/viewport/build combinations.

Checked dark backgrounds, readable foreground, flex/grid layout, rounded controls, opacity, gradients, responsive navigation, focus outlines, shortcuts open/close (button and Escape), Home navigation and direct workspace reload. Uploaded a generated WAV through the actual file input and checked transient decoding and populated card styling. Uploaded invalid audio and checked the existing alert and restored styled loader. Fixture checks cover spinner animation, disabled-button styling/opacity, and lyric/mixer utility colors. Production CSS checks reject cascade layers, property registration and unsupported modern color functions. `git diff --check` passed.

Re-run:

```bash
npm ci
npm run setup:browser-compat
npm run build
npm run test:browser-compat -- --base /
GITHUB_PAGES=true npm run build
npm run test:browser-compat -- --base /weblooper/
```

Screenshots, versions, executable hashes, assertion records and build identifiers are saved under ignored `.browser-compat.local/`. Root and Pages artifacts have separate prefixes. The pre-migration baseline remains there too.

## Limits and follow-ups

- **Not deployed or pushed.** The public GitHub Pages URL still requires the normal deployment, followed by a LAVA STUDIO check.
- External service scripts were replaced with empty responses during deterministic tests. YouTube playback, Google Drive sign-in, WebGPU separation, OPFS workflows and Android tab capture were not verified. Styling support does not add missing APIs.
- The invalid-file test exposed an existing decoder fallback rejection (`Cannot decode detached ArrayBuffer`). The alert and styled-loader recovery work; this exact intentional invalid-file rejection is recorded separately, not treated as an unexpected styling regression. Decoder source was left unchanged.
- `npm ci` reports **9 dependency advisories (3 moderate, 6 high)**. Several involve the Tailwind 3 build-tool dependency chain, with npm proposing Tailwind 4 as its fix, which would undo this compatibility change. Other advisories involve existing Vite/protobufjs dependencies. They were not silently auto-fixed or represented as resolved. Dependency hardening needs separate review; build tooling should process trusted project sources only. `npm audit --omit=dev` earlier reported no production-dependency advisories, but the project also lists some bundled audio packages as devDependencies, so that classification alone is not a complete runtime security assessment.
- Historical browser provisioning was exercised on macOS ARM64, not Linux or the LAVA device. Do not use the historical test browser for ordinary browsing or accounts.

## Background sources

- https://tailwindcss.com/docs/compatibility
- https://developer.chrome.com/blog/cascade-layers
