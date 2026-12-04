/** Checking for a newer version (decision 150). */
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
  checkNow: '立即檢查…'
}
