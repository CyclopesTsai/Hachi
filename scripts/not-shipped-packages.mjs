/**
 * Production dependencies that are installed but never loaded by Hachi, so they are left out
 * of the packaged app (electron-builder.config.mjs) and out of the license audit
 * (scripts/check-licenses.mjs). Each entry says why it is safe to drop.
 */
export const NOT_SHIPPED_PACKAGES = new Map([
  // js-yaml (used by electron-updater) needs argparse only for its command-line tool
  // (bin/js-yaml.js); the library itself never loads it. Python-2.0 is not on the allow-list.
  ['argparse', 'js-yaml command-line tool only']
])
