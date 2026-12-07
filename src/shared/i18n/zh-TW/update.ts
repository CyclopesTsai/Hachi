/** Checking for a newer version (decision 150) and installing it from the App (151). */
export const update = {
  title: '檢查更新',
  checking: '正在向 GitHub 查詢最新版本…',
  newerTitle: '有新版本',
  newer: (latest: string, current: string) => `Hachi ${latest} 已發佈，目前使用的是 ${current}。`,
  publishedAt: (date: string) => `發佈日期：${date}`,
  upToDate: (current: string) => `目前使用的 ${current} 已是最新版本。`,
  failed: '無法檢查新版本',
  errors: {
    network: (detail: string) => `無法連線到 GitHub（${detail}）。請確認網路或 Proxy 設定後再試。`,
    rateLimited: 'GitHub 暫時限制了這個網路的查詢次數，請過一段時間再試。',
    noRelease: 'GitHub 上還沒有發佈的版本。',
    invalid: 'GitHub 回傳的資料無法解讀。'
  },
  lastKnown: (version: string, at: string) => `上次查到的最新版本：${version}（${at} 查詢）`,
  download: '前往下載',
  skip: '略過這個版本',
  skipped: '已略過這個版本：狀態列不再提醒，之後有更新的版本時會再提醒。',
  unskip: '恢復提醒',
  retry: '再試一次',
  indicator: (version: string) => `新版本 ${version}`,
  indicatorTitle: '有新版本，點一下查看',
  settingsLabel: '更新',
  autoCheck: '啟動時自動檢查新版本（每天最多一次）',
  checkNow: '立即檢查…',
  // Installing from the App (decision 151).
  downloadInstall: '下載並安裝',
  downloading: (version: string, percent: number) => `正在下載 Hachi ${version}…（${percent}%）`,
  downloadingHint: '關閉這個視窗也會在背景繼續下載。',
  cancelDownload: '取消下載',
  readyTitle: '新版本已下載',
  ready: (version: string) => `Hachi ${version} 已下載，會在結束 Hachi 時安裝。`,
  restartNow: '立即重新啟動',
  installOnQuit: '稍後（下次結束時安裝）',
  willInterrupt: (items: string) => `重新啟動會中止：${items}。`,
  interrupt: {
    runner: '執行中的 Runner',
    websocket: 'WebSocket 連線',
    mock: '執行中的 Mock Server'
  },
  listSeparator: '、',
  installFailedTitle: '無法更新',
  installErrors: {
    network: (detail: string) =>
      `無法下載新版本（${detail}）。請確認網路或 Proxy 設定後再試，或前往下載頁面手動安裝。`,
    checksum: (_detail: string) =>
      '下載的檔案與發佈資訊的檢查碼不符，已刪除。請前往下載頁面手動安裝。',
    versionMismatch: (_detail: string) =>
      '這個版本的更新資訊不一致，因此沒有下載。請前往下載頁面手動安裝。',
    install: (detail: string) =>
      `無法啟動安裝程式（${detail}），Hachi 會繼續執行。請前往下載頁面手動安裝。`
  },
  manual: {
    dev: '開發模式不會在 App 內更新，請前往下載頁面。',
    portable: '免安裝版無法在 App 內更新，請下載新的免安裝版取代目前的檔案。',
    unsigned: '這個 macOS 版本尚未經過 Apple 簽章，無法在 App 內更新，請前往下載頁面下載新版。',
    readOnly: '請先把 Hachi 移到「應用程式」資料夾，之後才能在 App 內更新。這次請前往下載頁面。',
    unsupported: '這個平台無法在 App 內更新，請前往下載頁面。'
  },
  indicatorDownloading: (version: string, percent: number) => `下載 ${version}…（${percent}%）`,
  indicatorReady: (version: string) => `重新啟動以更新到 ${version}`,
  autoDownload: '自動在背景下載新版本（每次約 100 MB，結束 Hachi 時安裝）'
}
