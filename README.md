# ShipBuild GitHub Action & CI/CD Uploader

Official GitHub Action and CI/CD templates for **[ShipBuild](https://shipbuild.cloud)** — free Over-The-Air (OTA) mobile app distribution for **iOS (`.ipa`)** and **Android (`.apk` / `.aab`)** builds up to **2 GB**.

- **Website:** [https://shipbuild.cloud](https://shipbuild.cloud)
- **CLI Package (npm):** [`shipbuild-cli`](https://www.npmjs.com/package/shipbuild-cli) (`npx shipbuild-cli upload`)
- **API & CLI Docs:** [shipbuild.cloud/docs](https://shipbuild.cloud/docs)

---

## Quick Start (GitHub Actions)

Add `SHIPBUILD_TOKEN` to your repository **Settings → Secrets and variables → Actions**, then use `Tech-Evolver/shipbuild-action@v1`:

```yaml
- name: Upload build to ShipBuild
  id: shipbuild
  uses: Tech-Evolver/shipbuild-action@v1
  with:
    file: ./build/app-release.apk # or .aab / .ipa
    token: ${{ secrets.SHIPBUILD_TOKEN }}
    workspace: your-workspace-slug
    channel: qa
    notes: "CI Build #${{ github.run_number }}"

- name: Print install link
  run: echo "Install URL: ${{ steps.shipbuild.outputs.share-url }}"
```

---

## Why ShipBuild?

| Feature | ShipBuild |
|---|---|
| **Upload Limit** | Up to **2 GB** free (512 MB guest, no account needed) |
| **Android `.aab` Support** | Automatic conversion to a sideloadable universal `.apk` |
| **iOS Wireless OTA** | Signed `itms-services://` Safari install + 1-tap UDID lookup |
| **CI/CD Ready** | GitHub Action, Fastlane, and `npx shipbuild-cli` |
| **Access Controls** | Optional password locks, install limits, auto-expiry, `noindex` privacy |

---

## Free Browser-Only Developer Utilities

- [Online IPA Inspector](https://shipbuild.cloud/tools/ipa-inspector) — Inspect `Info.plist` & `.mobileprovision` UDIDs locally in your browser
- [Online APK Analyzer](https://shipbuild.cloud/tools/apk-analyzer) — Check `AndroidManifest.xml`, SDK targets, ABIs, and v2/v3 signatures
- [AAB to APK Converter](https://shipbuild.cloud/aab-to-apk-converter) — Convert Play-ready `.aab` bundles into installable universal APKs
- [iPhone UDID Lookup](https://shipbuild.cloud/udid) — Get a tester's iPhone/iPad UDID in Safari without a Mac or Xcode

---

## Examples Included

Browse [`examples/`](./examples) for ready-to-paste templates:
- [`examples/github-actions-android.yml`](./examples/github-actions-android.yml)
- [`examples/github-actions-ios.yml`](./examples/github-actions-ios.yml)
- [`examples/react-native-expo.yml`](./examples/react-native-expo.yml)
- [`examples/flutter-ota.yml`](./examples/flutter-ota.yml)
- [`examples/Fastfile`](./examples/Fastfile)

---

## License

MIT © [ShipBuild](https://shipbuild.cloud)
