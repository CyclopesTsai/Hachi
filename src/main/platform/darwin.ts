/**
 * macOS-specific behavior.
 */
import { execFile } from 'node:child_process'
import { BrowserWindow, Menu, app, type MenuItemConstructorOptions } from 'electron'
import { APP_COPYRIGHT, APP_NAME, LEGAL_NOTICE } from '@shared/app-info'
import { readAppleRoots, verifyWithSecurity } from './darwin-trust'
import type { PlatformAdapter } from './types'

export const darwinAdapter: PlatformAdapter = {
  id: 'darwin',

  gitCandidates() {
    return ['/opt/homebrew/bin/git', '/usr/local/bin/git', '/usr/bin/git']
  },

  gitUsable(file) {
    if (file !== '/usr/bin/git') return Promise.resolve(true)
    // `xcode-select -p` fails when the Command Line Tools are not installed.
    return new Promise((resolve) => {
      execFile('/usr/bin/xcode-select', ['-p'], { timeout: 5000 }, (error) => resolve(!error))
    })
  },

  verifyServerChain(host, pems) {
    return verifyWithSecurity(host, pems)
  },

  appleRootCertificates() {
    return readAppleRoots()
  },

  setup() {
    app.setAboutPanelOptions({
      applicationName: APP_NAME,
      applicationVersion: app.getVersion(),
      copyright: APP_COPYRIGHT,
      // Appropriate Legal Notices (AGPL-3.0 section 5(d)).
      credits: LEGAL_NOTICE.split('\n\n').slice(1).join('\n\n')
    })
  },

  leadingMenus({ openSettings, checkForUpdates }): MenuItemConstructorOptions[] {
    // macOS always titles the first menu with the app name; set label explicitly for dev runs.
    return [
      {
        label: APP_NAME,
        submenu: [
          { role: 'about', label: `About ${APP_NAME}` },
          { label: 'Check for Updates…', click: checkForUpdates },
          { type: 'separator' },
          // No ⌘, / ⌘H / ⌥⌘H shortcuts (decision 49), so plain items instead of roles.
          { label: 'Settings…', click: openSettings },
          { type: 'separator' },
          { role: 'services' },
          { type: 'separator' },
          { label: `Hide ${APP_NAME}`, click: () => app.hide() },
          {
            label: 'Hide Others',
            click: () => Menu.sendActionToFirstResponder('hideOtherApplications:')
          },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit', label: `Quit ${APP_NAME}` }
        ]
      }
    ]
  },

  fileMenuSettings(): MenuItemConstructorOptions[] {
    return []
  },

  fileMenuTail(): MenuItemConstructorOptions[] {
    // ⌘W closes the active tab (File → Close Tab); Close Window has no shortcut.
    return [{ label: 'Close Window', click: () => BrowserWindow.getFocusedWindow()?.close() }]
  },

  redoAccelerator: 'Shift+CmdOrCtrl+Z',

  editMenuItems(): MenuItemConstructorOptions[] {
    return [
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      { role: 'pasteAndMatchStyle' },
      { role: 'delete' },
      { role: 'selectAll' },
      { type: 'separator' },
      {
        label: 'Substitutions',
        submenu: [
          { role: 'showSubstitutions' },
          { type: 'separator' },
          { role: 'toggleSmartQuotes' },
          { role: 'toggleSmartDashes' },
          { role: 'toggleTextReplacement' }
        ]
      },
      { label: 'Speech', submenu: [{ role: 'startSpeaking' }, { role: 'stopSpeaking' }] }
    ]
  },

  undoOutsideWindow(direction) {
    Menu.sendActionToFirstResponder(`${direction}:`)
  },

  windowMenu(minimize): MenuItemConstructorOptions {
    // role "window" makes macOS list the open windows here; Zoom / Bring All to Front
    // have no shortcuts.
    return {
      label: 'Window',
      role: 'window',
      submenu: [
        { label: 'Minimize', click: minimize },
        { role: 'zoom' },
        { type: 'separator' },
        { role: 'front' }
      ]
    }
  },

  helpMenu(items: MenuItemConstructorOptions[]): MenuItemConstructorOptions {
    // role "help": macOS adds its menu search field to this menu.
    return { role: 'help', submenu: items }
  }
}
