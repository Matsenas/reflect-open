import type { Section } from '@reflect/app'

export type MobileTab = 'daily' | 'all' | 'tasks'

/**
 * The tab that lights for a history entry of `section`. Chat sits in the All
 * tab, where asking is next to searching.
 */
export function mobileTabForSection(section: Section): MobileTab {
  // The planner is desktop-only (FORK.md); its entries light the Tasks tab.
  if (section === 'planner') {
    return 'tasks'
  }
  return section === 'chat' ? 'all' : section
}
