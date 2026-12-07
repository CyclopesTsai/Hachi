import type { Messages } from '../zh-TW'

export const update: Messages['update'] = {
  title: 'Check for Updates',
  checking: 'Asking GitHub for the latest version…',
  newerTitle: 'A New Version Is Available',
  newer: (latest, current) => `Hachi ${latest} has been released. You are using ${current}.`,
  publishedAt: (date) => `Released on ${date}`,
  upToDate: (current) => `You are using the latest version (${current}).`,
  failed: 'Could not check for updates',
  errors: {
    network: (detail) =>
      `Could not reach GitHub (${detail}). Check the network or the proxy settings and try again.`,
    rateLimited: 'GitHub is limiting requests from this network for now. Try again later.',
    noRelease: 'No version has been released on GitHub yet.',
    invalid: 'The answer from GitHub could not be read.'
  },
  lastKnown: (version, at) => `Latest version last found: ${version} (checked ${at})`,
  download: 'Go to Download',
  skip: 'Skip This Version',
  skipped:
    'This version is skipped: no reminder in the status bar until a newer version comes out.',
  unskip: 'Remind Me',
  retry: 'Try Again',
  indicator: (version) => `New version ${version}`,
  indicatorTitle: 'A new version is available. Click to see it.',
  settingsLabel: 'Updates',
  autoCheck: 'Check for a new version at startup (at most once a day)',
  checkNow: 'Check Now…',
  downloadInstall: 'Download and Install',
  downloading: (version, percent) => `Downloading Hachi ${version}… (${percent}%)`,
  downloadingHint: 'The download goes on in the background if you close this window.',
  cancelDownload: 'Cancel Download',
  readyTitle: 'The New Version Is Downloaded',
  ready: (version) => `Hachi ${version} is downloaded and will be installed when you quit Hachi.`,
  restartNow: 'Restart Now',
  installOnQuit: 'Later (Install When Quitting)',
  willInterrupt: (items) => `Restarting stops: ${items}.`,
  interrupt: {
    runner: 'running Runners',
    websocket: 'WebSocket connections',
    mock: 'running Mock Servers'
  },
  listSeparator: ', ',
  installFailedTitle: 'Could Not Update',
  installErrors: {
    network: (detail) =>
      `Could not download the new version (${detail}). Check the network or the proxy settings and try again, or install it from the download page.`,
    checksum: () =>
      'The downloaded file does not match the checksum of the release, so it was deleted. Install the new version from the download page.',
    versionMismatch: () =>
      'The update information of this release does not match, so nothing was downloaded. Install the new version from the download page.',
    install: (detail) =>
      `The installer could not be started (${detail}); Hachi keeps running. Install the new version from the download page.`
  },
  manual: {
    dev: 'Development builds do not update themselves. Use the download page.',
    portable:
      'The portable version cannot update itself. Download the new portable version and replace this file.',
    unsigned:
      'This macOS build is not signed by Apple, so it cannot update itself. Download the new version from the download page.',
    readOnly:
      'Move Hachi to the Applications folder first; then it can update itself. This time, use the download page.',
    unsupported: 'Hachi cannot update itself on this platform. Use the download page.'
  },
  indicatorDownloading: (version, percent) => `Downloading ${version}… (${percent}%)`,
  indicatorReady: (version) => `Restart to update to ${version}`,
  autoDownload:
    'Download new versions in the background (about 100 MB each, installed when you quit Hachi)'
}
