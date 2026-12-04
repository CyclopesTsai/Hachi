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
  checkNow: 'Check Now…'
}
