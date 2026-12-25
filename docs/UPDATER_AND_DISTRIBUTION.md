# Pravix Auto-Updater & Release Distribution

This document details the auto-updater system, GitHub Releases distribution pipeline, and the step-by-step release process for **Pravix Desktop Music Player**.

---

## 1. Auto-Updater Architecture

Pravix uses a hybrid update architecture combining **GitHub Releases HTTP header inspection** with **electron-updater NSIS silent installers**.

```mermaid
flowchart TD
    AppLaunch["App Startup (1s delay) or User Clicks 'Check for updates'"] --> QueryGitHub["Fetch https://github.com/prince6219/Pravix/releases/latest (HEAD/GET)"]
    QueryGitHub --> CompareVersions{"Newer Version Tag on GitHub?"}
    
    CompareVersions -->|No / Same Version| UpToDate["Display 'Up to date' in Settings"]
    CompareVersions -->|Yes (e.g. v1.1.2 > 1.1.1)| ShowChip["Render 'Update' Button in TopBar & Desktop Notification"]
    
    ShowChip --> UserClick["User Clicks 'Update'"]
    UserClick --> DownloadLatestYml["electron-updater downloads latest.yml from GitHub Release Assets"]
    DownloadLatestYml --> VerifySHA["Verify Binary Name, Size & SHA-512 Checksum"]
    VerifySHA --> DownloadSetup["Download Pravix-Setup.exe (0% -> 100% progress)"]
    DownloadSetup --> Ready["Render 'Restart to update' Chip"]
    Ready --> RestartApp["Silently Run Installer & Relaunch Pravix as New Version"]
```

---

## 2. Configuration & Release Target

Pravix is configured to pull updates from the official repository:

* **Repository:** `https://github.com/prince6219/Pravix`
* **Owner:** `prince6219`
* **Repo:** `Pravix`
* **Publish Configuration (`package.json`):**
  ```json
  "publish": [
    {
      "provider": "github",
      "owner": "prince6219",
      "repo": "Pravix"
    }
  ]
  ```
* **Releases Target (`electron/updater.ts`):**
  ```ts
  const RELEASES = "https://github.com/prince6219/Pravix/releases";
  export const DOWNLOAD_PAGE = "https://github.com/prince6219/Pravix/releases/latest";
  const FIRST_CHECK_MS = 1_000; // Automatic check 1 second after app launch
  const CHECK_EVERY_MS = 6 * 60 * 60 * 1000; // Recurring check every 6 hours
  ```

---

## 3. The Critical Role of `latest.yml`

> [!IMPORTANT]
> `electron-updater` **CANNOT** update the application with `Pravix-Setup.exe` alone.  
> It strictly requires `latest.yml` in the GitHub release assets.

When `latest.yml` is missing, `electron-updater` throws a 404 error, and Pravix falls back to displaying:  
`"The update couldn't download. Download it from GitHub instead."`

### What `latest.yml` Contains:
```yaml
version: 1.1.2
files:
  - url: Pravix-Setup.exe
    sha512: 1Q0NnDf36ih9rHWYaaQxxOrwMLy5RbJhKollKrGkY1AhM+ZuR97GlQdxWmnRhsgab+OkXloAoc/MTqXByDvveg==
    size: 134169015
path: Pravix-Setup.exe
sha512: 1Q0NnDf36ih9rHWYaaQxxOrwMLy5RbJhKollKrGkY1AhM+ZuR97GlQdxWmnRhsgab+OkXloAoc/MTqXByDvveg==
releaseDate: '2026-11-22T17:41:45.801Z'
```

---

## 4. How to Publish a New Update on GitHub

Follow this exact runbook when publishing an update:

### Step 1: Bump Version & Compile
1. In `package.json`, bump the version (e.g., `"version": "1.1.2"`).
2. Run the build pipeline:
   ```powershell
   npm run build
   npx electron-builder --win nsis
   ```
3. This creates 3 required assets in `release/`:
   * `release/Pravix-Setup.exe` (The installer)
   * `release/Pravix-Setup.exe.blockmap` (Differential update blockmap)
   * `release/latest.yml` (The auto-updater metadata)

### Step 2: Create or Edit GitHub Release
1. Open the GitHub Releases page:  
   👉 **`https://github.com/prince6219/Pravix/releases/new`**
2. In **Choose a tag**, type the version with a `v` prefix (e.g., `v1.1.2`) and select **Create new tag on main**.
3. Set **Release title** to `Pravix Desktop v1.1.2`.
4. In the **Attach binaries** section, drag and drop all 3 files from `release/`:
   - `Pravix-Setup.exe`
   - `Pravix-Setup.exe.blockmap`
   - `latest.yml`
5. Click **Publish release**.

Users running older versions of Pravix will automatically see the `Update` button appear in their top bar within 1 second of opening the app.
