import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { UpdateStatus } from '@/lib/desktop'
import { UpdatesSection } from './Updates'

const useUpdater = vi.hoisted(() => vi.fn())
vi.mock('@/state/updater', () => ({ useUpdater }))
vi.mock('@/lib/desktop', () => ({ useDesktopShell: () => true }))

const checked: UpdateStatus = {
  current_version: 'v0.1.0-alpha.1+local.202612181758.s46c47e9.rb83a92b',
  platform: 'linux', arch: 'amd64', repo: 'sandclave/studio',
  update_available: false, is_dev: false, can_self_update: false, managed_reason: 'readonly',
  checked_at: '2026-12-21T00:00:00Z',
}

function render(status: UpdateStatus, error = '') {
  useUpdater.mockReturnValue({ status, error, autoCheck: true, autoInstall: false })
  return renderToStaticMarkup(<UpdatesSection />)
}

it('distinguishes empty, failed and successful checks', () => {
  expect(render(checked)).toContain('No published releases found')
  const matched = { ...checked, latest_version: 'v0.1.0-alpha.1' }
  expect(render(matched, 'Offline')).toContain('Check failed')
  expect(render(matched)).toContain('Up to date')
})

it('offers a manual update for a system-wide Debian install', () => {
  const html = render({
    ...checked, latest_version: 'v0.1.0-rc.1', update_available: true,
    release_url: 'https://github.com/sandclave/studio/releases/tag/v0.1.0-rc.1',
  })
  expect(html).toContain('Update available (v0.1.0-rc.1)')
  expect(html).toContain('Download release')
  expect(html).toContain('package manager')
  expect(html).not.toContain('Download &amp; restart')
})
