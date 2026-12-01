import { useTabsStore } from '@renderer/stores/tabs-store'
import { resolveSubTab, type SubTabArea, type Tab } from './tab-model'

/** Sub-tabs of the editors, in the order they are shown. */
export const REQUEST_SUB_TABS = [
  'params',
  'headers',
  'body',
  'auth',
  'scripts',
  'tests',
  'settings'
] as const
export const WS_SUB_TABS = ['params', 'headers', 'auth', 'settings'] as const
export const COLLECTION_SUB_TABS = ['variables', 'headers', 'auth', 'scripts'] as const
export const FOLDER_SUB_TABS = ['headers', 'auth', 'scripts'] as const
export const MOCK_SUB_TABS = ['routes', 'ws', 'log'] as const
export const EXAMPLE_SUB_TABS = ['headers', 'body'] as const

/**
 * Props for a `<Tabs>` whose selection is remembered by its tab (decision 148): `available`
 * are the sub-tabs shown right now, the first one is the default.
 */
export function subTabProps(
  tab: Tab,
  area: SubTabArea,
  available: readonly [string, ...string[]]
): { value: string; onValueChange: (value: string) => void } {
  return {
    value: resolveSubTab(tab.subTabs[area], available),
    onValueChange: (value) => useTabsStore.getState().setSubTab(tab.key, area, value)
  }
}
