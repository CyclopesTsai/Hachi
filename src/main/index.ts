import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { BrowserWindow, app, dialog, nativeTheme, session, shell } from 'electron'
import { APP_NAME, WORKSPACE_DIR_NAME } from '@shared/app-info'
import { isHachiError } from '@shared/errors'
import type {
  CloseRequest,
  EventPayloads,
  HttpSendInput,
  WorkspaceInfo,
  WsConnectInput
} from '@shared/ipc/api'
import type { HttpResult } from '@shared/http'
import { HISTORY_INDEX_FILE } from '@shared/schemas/history'
import { hasScripts, SCRIPT_TOTAL_TIMEOUT_DEFAULT_MS } from '@shared/scripts'
import { findRequestByPath } from '@shared/tree'
import { SESSIONS_DIR } from '@shared/schemas/session'
import { EVENTS, type EventChannel, type MenuCommand } from '@shared/ipc/channels'
import { LATEST_RELEASE_API, parseFeedOverride, RELEASE_DOWNLOAD_BASE } from '@shared/update'
import { selectDirectory } from './dialogs'
import { createSenderValidator } from './ipc/handler'
import { registerIpcHandlers } from './ipc/register'
import { installMenu, type MenuActions } from './menu'
import { platform } from './platform'
import { currentSelfUpdateFacts, selfUpdateBlocker } from './platform/self-update'
import { effectiveLanguage, setLanguage, systemLanguage } from '@shared/i18n'
import { applySecurityPolicies } from './security'
import { CollectionService, type TrashFn } from './services/collection-service'
import { APP_CONFIG_FILE, ConfigService } from './services/config-service'
import { EnvironmentService } from './services/environment-service'
import { HistoryService } from './services/history-service'
import { SessionService } from './services/session-service'
import { WsService } from './services/ws/ws-service'
import { resolveInherited } from './services/http/build-request'
import { HttpService } from './services/http/http-service'
import { TransferService } from './services/transfer-service'
import { GitService } from './services/git/git-service'
import { AskpassServer, promptKind } from './services/git/askpass'
import { RuntimeVariables } from './services/runtime-variables'
import { ScriptHost } from './services/scripts/script-host'
import { CookieService } from './services/cookie-service'
import { MockServers } from './services/mock/mock-server'
import { MockStore } from './services/mock/mock-store'
import { RequestExecutor } from './services/http/executor'
import { RunnerService } from './services/runner-service'
import { UpdateChecker } from './services/update-checker'
import {
  UpdateInstaller,
  updaterProxyConfig,
  type UpdaterBackend
} from './services/update-installer'
import { createElectronUpdaterBackend } from './services/electron-updater-backend'
import { WorkspaceService } from './services/workspace-service'
import { loadRedoc } from './redoc'
import { createMainWindow, getRendererUrl } from './window'

app.setName(APP_NAME)

// Lets automated tests (and power users) isolate app data, e.g. HACHI_USER_DATA_DIR=/tmp/hachi.
if (process.env.HACHI_USER_DATA_DIR) {
  app.setPath('userData', path.resolve(process.env.HACHI_USER_DATA_DIR))
}

let mainWindow: BrowserWindow | null = null

function send<C extends EventChannel>(channel: C, payload: EventPayloads[C]): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload)
}

function showError(error: unknown): void {
  const message = isHachiError(error) ? error.message : String(error)
  void dialog.showMessageBox({
    type: 'error',
    title: APP_NAME,
    message: 'Operation failed',
    detail: message
  })
}

async function bootstrap(): Promise<void> {
  await app.whenReady()
  platform.setup()

  const rendererUrl = getRendererUrl()
  const isTrustedSender = createSenderValidator(rendererUrl)
  applySecurityPolicies((url) => isTrustedSender(url))

  const config = new ConfigService(path.join(app.getPath('userData'), APP_CONFIG_FILE))
  await config.load()
  nativeTheme.themeSource = config.get().theme
  // Interface language (issue #6). HACHI_SYSTEM_LANGUAGE stands in for the system's in tests.
  const systemLang = systemLanguage(
    process.env.HACHI_SYSTEM_LANGUAGE
      ? [process.env.HACHI_SYSTEM_LANGUAGE]
      : app.getPreferredSystemLanguages()
  )
  setLanguage(effectiveLanguage(config.get().ui.language, systemLang))

  const trash: TrashFn = (absPath) => shell.trashItem(absPath)
  const workspaces = new WorkspaceService(config, undefined, trash)
  const collections = new CollectionService(trash)
  const environments = new EnvironmentService(trash)
  // Mock Servers (decision 133): files in the Workspace, servers stop on switch / quit.
  const mocks = new MockStore(trash)
  const mockServers = new MockServers((event) => send(EVENTS.mockEvent, event))
  app.on('will-quit', () => void mockServers.stopAll())
  const sessions = new SessionService(path.join(app.getPath('userData'), SESSIONS_DIR))
  const history = new HistoryService(
    path.join(app.getPath('userData'), HISTORY_INDEX_FILE),
    () => config.get().history.maxEntries
  )
  await history.load()

  // Cookie jar of the current Workspace, kept in userData (decision 129).
  const cookies = new CookieService(app.getPath('userData'), (error) =>
    console.warn(`[cookies] ${String(error)}`)
  )
  let cookiesFlushed = false
  /** Writes the cookie jar now (Restart Now, decision 151); quitting then has nothing to do. */
  const flushCookies = async (): Promise<void> => {
    if (!cookies.dirty()) return
    await cookies.flush().catch((error: unknown) => console.warn(`[cookies] ${String(error)}`))
  }
  app.on('before-quit', (event) => {
    if (cookiesFlushed || !cookies.dirty()) return
    event.preventDefault()
    void cookies.flush().finally(() => {
      cookiesFlushed = true
      app.quit()
    })
  })

  // Collections, environments and history follow the current Workspace. Files are not
  // watched: changes made outside Hachi are picked up with the reload button.
  let openedPath: string | null = null
  workspaces.onChange((current) => {
    if ((current?.path ?? null) === openedPath) return // e.g. a rename: same folder
    openedPath = current?.path ?? null
    void collections.open(current?.path ?? null, current?.id ?? null)
    environments.open(current?.path ?? null)
    mocks.open(current?.path ?? null)
    void mockServers.stopAll()
    void cookies.open(current?.id ?? null)
    ws.disconnectAll()
    runner.cancelAll()
    if (current) void history.sync(current.path).catch(showError)
  })
  collections.onChange((tree) => send(EVENTS.treeChanged, tree))
  history.onChange(() => {
    void history
      .usage(workspaces.getCurrent()?.path ?? null)
      .then((usage) => send(EVENTS.historyChanged, usage))
  })

  // Runtime variables (decision 71) and the script sandbox process (decision 85).
  const runtime = new RuntimeVariables()
  const scriptHost = new ScriptHost()
  app.on('will-quit', () => scriptHost.dispose())

  const requestDeps = {
    getContainerChain: (parentId: string | null) => collections.getChainFor(parentId),
    resolveInherited,
    getVariableLayers: async (parentId: string | null, environmentId: string | null) => {
      const ws = workspaces.getCurrent()
      const layers = [
        ws ? runtime.layer(ws.path) : null,
        await environments.layer(environmentId),
        await collections.getCollectionLayer(parentId)
      ]
      return layers.filter((l) => l !== null)
    },
    getWorkspaceSettings: () => workspaces.getSettings(),
    getProxySettings: () => config.get().proxy,
    // Client certificates (decision 147), for HTTP and WebSocket.
    getClientCertificates: () => config.get().clientCertificates,
    // Platform-specific system proxy lookup is delegated to Chromium (macOS / Windows / Linux).
    resolveSystemProxy: (url: string) => session.defaultSession.resolveProxy(url),
    userAgent: `${APP_NAME}/${app.getVersion()}`
  }
  // OAuth 2.0 authorization code opens the system browser (decision 128).
  const http = new HttpService({
    ...requestDeps,
    openBrowser: (url) => shell.openExternal(url),
    cookieJar: () => cookies.current(),
    fileAccess: () => {
      const ws = workspaces.getCurrent()
      return { root: ws?.path ?? null, trustedOutside: !!ws && config.isFileTrusted(ws.path) }
    },
    tlsCheck: {
      verifySystem: (host, pems) => platform.verifyServerChain(host, pems),
      appleRoots: () => platform.appleRootCertificates()
    },
    ccadbDir: path.join(app.getPath('userData'), 'ccadb')
  })
  // Installing a newer version from the App (decision 151). HACHI_UPDATE_FEED (tests) replaces
  // where release files are downloaded from: https, or http to this machine only.
  const feedOverride = process.env.HACHI_UPDATE_FEED
    ? parseFeedOverride(process.env.HACHI_UPDATE_FEED)
    : null
  if (process.env.HACHI_UPDATE_FEED) {
    console.warn(
      feedOverride
        ? `[update] release files from ${feedOverride} (HACHI_UPDATE_FEED)`
        : '[update] HACHI_UPDATE_FEED ignored: only https, or http to this machine'
    )
  }
  let updaterBackend: UpdaterBackend | null = null
  const installer: UpdateInstaller = new UpdateInstaller({
    blocker: selfUpdateBlocker(await currentSelfUpdateFacts()),
    currentVersion: app.getVersion(),
    feedBase: feedOverride ?? RELEASE_DOWNLOAD_BASE,
    backend: () =>
      (updaterBackend ??= createElectronUpdaterBackend({
        proxyCredentials: () => {
          const { mode, username, password } = config.get().proxy
          return mode === 'custom' && username ? { username, password } : null
        },
        // The smoke test's "installer" is not one: never run it when the test quits.
        installOnQuit: !feedOverride,
        installFailed: (detail) => {
          installer.installFailed(detail)
          closeConfirmed = false
        },
        log: (message) => console.warn(message)
      })),
    // electron-updater's own session ('electron-updater') follows the App proxy.
    prepare: () =>
      session.fromPartition('electron-updater').setProxy(updaterProxyConfig(config.get().proxy)),
    emit: () => send(EVENTS.updateChanged, updates.status()),
    log: (message) => console.warn(message)
  })
  /** The automatic download (off by default): a newer, not skipped version just found. */
  const downloadInBackground = (): void => {
    const status = updates.status()
    const { autoCheck, autoDownload } = config.get().updates
    if (!autoCheck || !autoDownload || !status.newer || status.skipped || !status.latest) return
    void installer.download(status.latest.version, { background: true })
  }
  // Newer version on GitHub Releases (decision 150). HACHI_UPDATE_URL: a test server.
  const updates: UpdateChecker = new UpdateChecker({
    currentVersion: app.getVersion(),
    url: process.env.HACHI_UPDATE_URL || LATEST_RELEASE_API,
    fetch: (url) =>
      http.fetchPublic(url, {
        runId: 'update-check',
        maxBytes: 1024 * 1024,
        timeoutMs: 30_000,
        headers: [
          ['Accept', 'application/vnd.github+json'],
          ['X-GitHub-Api-Version', '2022-11-28']
        ]
      }),
    getSettings: () => config.get().updates,
    saveSettings: async (patch, notify) => {
      await config.setUpdates(patch, notify)
    },
    emit: (status) => send(EVENTS.updateChanged, status),
    install: () => installer.status(),
    checked: () => {
      installer.clearError()
      downloadInBackground()
    },
    log: (message) => console.warn(message)
  })
  const transfer = new TransferService(collections, environments, loadRedoc)
  // git asks for credentials through a dialog (decision 113). The helper runs this
  // binary as Node (ELECTRON_RUN_AS_NODE): keep the RunAsNode fuse enabled.
  const gitPrompts = new Map<string, (value: string | null) => void>()
  const askpass = new AskpassServer(
    (prompt) =>
      new Promise((resolve) => {
        if (!mainWindow) return resolve(null)
        const id = randomUUID()
        gitPrompts.set(id, resolve)
        send(EVENTS.gitPrompt, { id, prompt, kind: promptKind(prompt) })
      })
  )
  app.on('will-quit', () => void askpass.stop())
  const git = new GitService(platform, trash, () => askpass.start())
  const variablesChanged = (change: {
    environmentId: string | null
    collectionId: string | null
  }): void => {
    const ws = workspaces.getCurrent()
    send(EVENTS.variablesChanged, { runtime: ws ? runtime.list(ws.path) : [], ...change })
  }
  runtime.onChange((workspacePath) => {
    if (workspaces.getCurrent()?.path === workspacePath) {
      variablesChanged({ environmentId: null, collectionId: null })
    }
  })
  const executor: RequestExecutor = new RequestExecutor({
    http,
    runtime,
    runScript: (input, host) => scriptHost.run(input, host),
    workspacePath: () => workspaces.getCurrent()?.path ?? null,
    isTrusted: (workspacePath) => config.isScriptTrusted(workspacePath),
    getEnvironment: (id) => (id ? environments.get(id).catch(() => null) : Promise.resolve(null)),
    getCollection: (parentId) => collections.getCollectionFor(parentId).catch(() => null),
    getVariableLayers: requestDeps.getVariableLayers,
    applyEnvironmentChanges: async (id, changes) => {
      await environments.applyVariableChanges(id, changes)
    },
    applyCollectionChanges: (id, changes) => collections.applyVariableChanges(id, changes),
    variablesChanged,
    getScriptChain: (parentId) => collections.getChainFor(parentId).catch(() => []),
    scriptTimeoutMs: () =>
      workspaces
        .getSettings()
        .then((s) => s.scriptTimeoutMs)
        .catch(() => SCRIPT_TOTAL_TIMEOUT_DEFAULT_MS),
    findRequest: async (parentId, path) => {
      const found = findRequestByPath(await collections.getTree(), parentId, path)
      if (!found) return null
      const { request } = await collections.getRequest(found.node.id)
      return request.type === 'http'
        ? { id: found.node.id, parentId: found.parent.id, request }
        : null
    }
  })
  const runner = new RunnerService({
    executor,
    cancelHttp: (runId) => {
      http.cancel(runId)
    },
    getTree: () => collections.getTree(),
    getRequest: async (id) => {
      const { request } = await collections.getRequest(id)
      return request.type === 'http' ? request : null
    },
    runtimeValues: () => {
      const ws = workspaces.getCurrent()
      return ws ? runtime.values(ws.path) : {}
    },
    getEnvironment: (id) => (id ? environments.get(id).catch(() => null) : Promise.resolve(null)),
    getCollection: (parentId) => collections.getCollectionFor(parentId).catch(() => null),
    hasContainerScripts: (parentId) =>
      collections
        .getChainFor(parentId)
        .then((chain) => chain.some((level) => hasScripts(level.scripts)))
        .catch(() => false),
    scriptsTrusted: () => {
      const ws = workspaces.getCurrent()
      return !!ws && config.isScriptTrusted(ws.path)
    },
    emit: (event) => send(EVENTS.runnerEvent, event),
    cookieJar: () => cookies.current()
  })

  const environmentName = (id: string | null): Promise<string | null> =>
    id
      ? environments
          .get(id)
          .then((e) => e.name)
          .catch(() => null)
      : Promise.resolve(null)

  // WebSocket connections are recorded in the history of the Workspace they were opened in.
  const wsContext = new Map<
    string,
    { workspacePath: string; requestId: string | null; environmentName: string | null }
  >()
  const ws = new WsService({
    ...requestDeps,
    cookieJar: () => cookies.current(),
    oauth2Header: async (auth) => {
      const token = await http.oauth2.tokenFor(auth)
      return `${auth.headerPrefix.trim()} ${token.accessToken}`.trim()
    },
    emit: (payload) => send(EVENTS.wsEvent, payload),
    onFinished: (summary) => {
      const context = wsContext.get(summary.connectionId)
      wsContext.delete(summary.connectionId)
      if (!context) return
      void history
        .add(context.workspacePath, {
          id: randomUUID(),
          type: 'websocket',
          sentAt: new Date(summary.startedAt).toISOString(),
          requestId: context.requestId,
          environmentName: context.environmentName,
          request: summary.request,
          result: {
            openedAt: summary.openedAt ? new Date(summary.openedAt).toISOString() : null,
            closedAt: new Date(summary.closedAt).toISOString(),
            closeCode: summary.closeCode,
            closeReason: summary.closeReason,
            error: summary.error,
            sent: summary.sent,
            received: summary.received
          }
        })
        .catch((error: unknown) => console.warn(`[history] not recorded: ${String(error)}`))
    }
  })

  const connectWs = async (input: WsConnectInput) => {
    const workspace = workspaces.getCurrent()
    if (workspace) {
      wsContext.set(input.connectionId, {
        workspacePath: workspace.path,
        requestId: input.requestId,
        environmentName: await environmentName(input.environmentId)
      })
    }
    return ws.connect(input)
  }

  /** Sends, then records the request (unresolved, no response body) in the history. */
  const sendHttp = async (input: HttpSendInput): Promise<HttpResult> => {
    const workspace = workspaces.getCurrent()
    const sentAt = new Date().toISOString()
    // Editor sends explain certificate failures (decision 132).
    const result = await executor.execute({ ...input, diagnoseTls: true })
    if (workspace && !(result.kind === 'error' && result.code === 'CANCELLED')) {
      await history
        .add(workspace.path, {
          id: randomUUID(),
          type: 'http',
          sentAt,
          requestId: input.requestId,
          environmentName: await environmentName(input.environmentId),
          request: input.request,
          result:
            result.kind === 'response'
              ? {
                  kind: 'response',
                  status: result.status,
                  statusText: result.statusText,
                  timeMs: result.timings.totalMs,
                  sizeBytes: result.bodyBytes
                }
              : {
                  kind: 'error',
                  code: result.code,
                  message: result.message,
                  timeMs: result.timings.totalMs
                }
        })
        .catch((error: unknown) => console.warn(`[history] not recorded: ${String(error)}`))
    }
    return result
  }

  await workspaces.restoreLast()

  const defaultWorkspaceDir = path.join(app.getPath('documents'), WORKSPACE_DIR_NAME)

  // Unsaved tabs: while the renderer reports unsaved changes, closing the window
  // (or quitting) is cancelled and the renderer asks the user first.
  let closeGuardDirty = false
  let quitRequested = false
  let pendingClose: CloseRequest['reason'] | null = null
  let closeConfirmed = false
  app.on('before-quit', () => {
    quitRequested = true
  })

  const ensureWindow = async (): Promise<BrowserWindow> => {
    if (mainWindow && !mainWindow.isDestroyed()) return mainWindow
    mainWindow = createMainWindow(config.get().window, (state) => {
      void config.setWindowState(state).catch(() => undefined)
    })
    const created = mainWindow
    created.on('close', (event) => {
      const reason = quitRequested ? 'quit' : 'close'
      quitRequested = false
      if (!closeGuardDirty || closeConfirmed) return
      event.preventDefault()
      pendingClose = reason
      send(EVENTS.appCloseRequested, { reason })
    })
    created.on('closed', () => {
      if (mainWindow === created) mainWindow = null
      ws.disconnectAll()
      runner.cancelAll()
      closeGuardDirty = false
      closeConfirmed = false
    })
    // A reloaded or crashed renderer has lost its tabs: nothing left to protect.
    created.webContents.on('did-start-loading', () => {
      closeGuardDirty = false
      ws.disconnectAll()
      runner.cancelAll()
    })
    created.webContents.on('render-process-gone', () => {
      closeGuardDirty = false
      ws.disconnectAll()
    })
    await new Promise<void>((resolve) =>
      created.webContents.once('did-finish-load', () => resolve())
    )
    return created
  }

  /**
   * Restart Now (decision 151), once unsaved tabs are answered: what quitting would stop is
   * stopped and written first, then the installer starts and Hachi quits. If it cannot
   * start, Hachi keeps running and the dialog shows why.
   */
  const installUpdate = async (): Promise<void> => {
    if (installer.status().phase !== 'ready') return
    ws.disconnectAll()
    runner.cancelAll()
    await mockServers.stopAll()
    await flushCookies()
    closeConfirmed = true
    if (!installer.install()) closeConfirmed = false
  }
  const restartToUpdate = (): void => {
    if (installer.status().phase !== 'ready') return
    if (closeGuardDirty && mainWindow) {
      pendingClose = 'update'
      send(EVENTS.appCloseRequested, { reason: 'update' })
      return
    }
    void installUpdate()
  }

  const confirmClose = (): void => {
    const reason = pendingClose
    pendingClose = null
    if (!reason || !mainWindow) return
    if (reason === 'update') return void installUpdate()
    closeConfirmed = true
    if (reason === 'quit') app.quit()
    else mainWindow.close()
  }

  const sendMenuCommand = (command: MenuCommand, extra: { path?: string } = {}): void => {
    void ensureWindow().then((win) => {
      win.focus()
      send(EVENTS.menuCommand, { command, ...extra })
    })
  }

  const openWorkspaceWithDialog = async (): Promise<WorkspaceInfo | null> => {
    const dir = await selectDirectory(mainWindow, {
      title: 'Open Workspace',
      defaultPath: defaultWorkspaceDir
    })
    return dir ? workspaces.open(dir) : null
  }

  // Opening a Workspace goes through the renderer, which asks about unsaved tabs first.
  const menuActions: MenuActions = {
    newWorkspace: () => sendMenuCommand('workspace.new'),
    switchWorkspace: () => sendMenuCommand('workspace.switch'),
    save: () => sendMenuCommand('request.save'),
    closeTab: () => sendMenuCommand('tab.close'),
    undo: () => sendMenuCommand('edit.undo'),
    redo: () => sendMenuCommand('edit.redo'),
    openSettings: () => sendMenuCommand('app.settings'),
    importFile: () => sendMenuCommand('import.file'),
    importCurl: () => sendMenuCommand('import.curl'),
    importBruno: () => sendMenuCommand('import.bruno'),
    showShortcuts: () => sendMenuCommand('help.shortcuts'),
    checkForUpdates: () => sendMenuCommand('help.checkUpdates'),
    openWorkspace: () => sendMenuCommand('workspace.open'),
    openRecentWorkspace: (workspacePath) =>
      sendMenuCommand('workspace.openRecent', { path: workspacePath }),
    clearRecentWorkspaces: () => {
      void config.clearRecentWorkspaces().catch(showError)
    }
  }

  // Reload / Developer Tools only in development (HACHI_PRODUCTION_MENU=1 lets tests check
  // the menu of packaged builds). Reloading would silently drop unsaved tabs.
  const menuOptions = {
    developerItems: !app.isPackaged && process.env.HACHI_PRODUCTION_MENU !== '1'
  }
  installMenu(config.get().recentWorkspaces, menuActions, menuOptions)
  let autoCheck = config.get().updates.autoCheck
  let autoDownload = config.get().updates.autoDownload
  config.onChange((next) => {
    // Turning the startup check on checks now (when the last check is a day old).
    if (next.updates.autoCheck && !autoCheck) void updates.autoCheck()
    // Turning the automatic download on downloads a newer version already found.
    if (next.updates.autoDownload && !autoDownload) downloadInBackground()
    autoCheck = next.updates.autoCheck
    autoDownload = next.updates.autoDownload
    setLanguage(effectiveLanguage(next.ui.language, systemLang))
    installMenu(next.recentWorkspaces, menuActions, menuOptions)
    send(EVENTS.configChanged, next)
  })
  workspaces.onChange((current) => send(EVENTS.workspaceChanged, current))

  registerIpcHandlers({
    systemLanguage: systemLang,
    config,
    workspaces,
    collections,
    http,
    environments,
    history,
    sessions,
    transfer,
    git,
    answerGitPrompt: (id, value) => {
      gitPrompts.get(id)?.(value)
      gitPrompts.delete(id)
    },
    runtime,
    variablesChanged,
    runner,
    cookies,
    mocks,
    mockServers,
    sendHttp,
    ws,
    connectWs,
    setCloseGuard: (dirty) => {
      closeGuardDirty = dirty
    },
    confirmClose,
    defaultWorkspaceDir,
    getWindow: () => mainWindow,
    isTrustedSender,
    openWorkspaceWithDialog,
    updates,
    installer,
    restartToUpdate
  })

  await ensureWindow()
  void updates.autoCheck()

  // macOS: re-create the window when the dock icon is clicked and no window is open.
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void ensureWindow()
  })
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })
  // Closing the window quits on every platform, macOS too (decision 110: the user expects
  // the red close button to end the app, not to keep it running in the Dock).
  app.on('window-all-closed', () => app.quit())
  bootstrap().catch((error: unknown) => {
    dialog.showErrorBox(`${APP_NAME} failed to start`, String(error))
    app.exit(1)
  })
}
