import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

import { LOCAL_REPLAY } from '../fixtures/local-replay'
import { ENGINE_RESULT, ENGINE_RESULT_ID, engineReplayAt } from '../fixtures/engine-frame/replay'

const PASSWORD = '123456'
// 测试替身只提供本地文件接口样本，不恢复产品中的演示回退。
const FILE_REPLAY = structuredClone(LOCAL_REPLAY)
FILE_REPLAY.durationS = 60
FILE_REPLAY.tracks[1]!.positions[1]!.time = 60

interface BrowserAudit {
  errors: string[]
  http404s: string[]
  nonLoopbackHosts: Set<string>
}

/** 记录 P6 页面产生的控制台错误、404 和非回环请求。 */
function auditBrowser(page: Page): BrowserAudit {
  const audit: BrowserAudit = { errors: [], http404s: [], nonLoopbackHosts: new Set() }
  page.on('console', (message) => { if (message.type() === 'error') audit.errors.push(message.text()) })
  page.on('pageerror', (error) => audit.errors.push(String(error)))
  page.on('response', (response) => { if (response.status() === 404) audit.http404s.push(response.url()) })
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.protocol !== 'data:' && url.hostname !== '127.0.0.1') audit.nonLoopbackHosts.add(url.hostname)
  })
  return audit
}

/** 通过正式登录表单进入工作区。 */
async function login(page: Page): Promise<void> {
  await page.goto('/login')
  await page.getByTestId('login-username').fill('operator')
  await page.getByTestId('login-password').fill(PASSWORD)
  await page.getByTestId('login-submit').click()
  await page.waitForURL('**/situation')
}

/** 在每个浏览器场景前恢复冻结的回放投影。 */
async function resetMock(request: APIRequestContext): Promise<void> {
  const response = await request.post('http://127.0.0.1:4173/api/v1/reset', {
    headers: { Origin: 'http://127.0.0.1:5173', 'X-Demo-Role': 'ADMIN' },
    data: { confirm: true },
  })
  expect(response.ok()).toBe(true)
}

test('P6 只读回放主链', async ({ page, request }) => {
  const audit = auditBrowser(page)
  await resetMock(request)
  await login(page)

  await page.route('**/api/v1/replays/local-file', (route) => route.fulfill({ json: { ok: true, data: FILE_REPLAY } }))
  await page.getByRole('link', { name: '历史回放', exact: true }).click()
  await page.waitForURL('**/replays')
  await expect(page.getByText('文件回放 · 00:00:00')).toBeVisible()
  await expect(page.getByTestId('replay-event-detail')).toContainText('位置记录')
  await expect(page.getByTestId('replay-timeline').locator('.replay-timeline__events button')).toHaveCount(0)
  await expect(page.getByText('SW-004')).toHaveCount(0)
  await page.getByTestId('replay-play').click()
  await expect(page.getByTestId('replay-play')).toHaveText('暂停')
  const cursor = page.locator('.replay-controls__slider span').first()
  await expect(cursor).not.toHaveText('00:00:00', { timeout: 4_000 })
  await page.getByTestId('replay-play').click()
  await expect(page.getByTestId('replay-play')).toHaveText('播放')
  const pausedTime = await cursor.textContent()
  await page.waitForTimeout(1_100)
  await expect(cursor).toHaveText(pausedTime ?? '')
  await page.getByRole('slider', { name: '回放进度' }).press('End')
  await expect(cursor).toHaveText('00:01:00')
  await page.getByRole('slider', { name: '回放进度' }).press('Home')
  await expect(cursor).toHaveText('00:00:00')

  expect(audit.errors).toEqual([])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('播放中拖动进度条遇到断连，保留时间轴并可再次拖动恢复', async ({ page, request }) => {
  await resetMock(request)
  await login(page)
  await page.route(`**/mission-results/${ENGINE_RESULT_ID}`, route => route.fulfill({
    json: { ok: true, data: { record: ENGINE_RESULT.record, replay: ENGINE_RESULT.replay } },
  }))
  const seeks: number[] = []
  await page.route('**/engine-replay?*', route => {
    const time = Number(new URL(route.request().url()).searchParams.get('time'))
    if (time >= 5) {
      seeks.push(time)
      if (seeks.length === 1) return route.abort('connectionreset')
    }
    return route.fulfill({ json: { ok: true, data: engineReplayAt(time) } })
  })
  await page.goto(`/replays?resultId=${ENGINE_RESULT_ID}`)
  const play = page.getByTestId('replay-play')
  await play.click()
  await expect(play).toHaveText('暂停')
  const slider = page.getByRole('slider', { name: '回放进度' })
  const runway = page.locator('.replay-controls__slider .el-slider__runway')
  async function dragTo(fraction: number) {
    const thumb = await slider.boundingBox(), track = await runway.boundingBox()
    if (!thumb || !track) throw new Error('回放进度条不可见。')
    await page.mouse.move(thumb.x + thumb.width / 2, thumb.y + thumb.height / 2)
    await page.mouse.down()
    await page.mouse.move(track.x + track.width * fraction, track.y + track.height / 2, { steps: 12 })
    await page.mouse.up()
  }
  await dragTo(0.8)
  await expect(page.getByRole('status').filter({ hasText: '已停在上次位置' })).toBeVisible()
  await expect(play).toHaveText('播放')
  await expect(page.getByText('回放数据损坏')).toHaveCount(0)
  await dragTo(0.9)
  await expect(slider).toHaveAttribute('aria-valuenow', '9')
  await expect(page.locator('.replay-controls__slider span').first()).toHaveText('00:00:09')
  await expect(page.getByText(/已停在上次位置/)).toHaveCount(0)
  expect(seeks).toEqual([8, 9])
})

test('P6 本地回放离页清理，重复进入重新加载后播放与暂停正常', async ({ page, request }) => {
  const audit = auditBrowser(page)
  await resetMock(request)
  await login(page)
  const replayRequests: string[] = []
  page.on('request', (outgoing) => {
    const path = new URL(outgoing.url()).pathname
    if (path.startsWith('/api/v1/replays')) replayRequests.push(path)
  })
  await page.route('**/api/v1/replays/local-file', (route) => route.fulfill({ json: { ok: true, data: FILE_REPLAY } }))
  const openReplay = async () => {
    const loaded = page.waitForResponse(response => response.request().method() === 'GET'
      && new URL(response.url()).pathname === '/api/v1/replays/local-file')
    await page.getByRole('link', { name: '历史回放', exact: true }).click()
    await page.waitForURL('**/replays')
    expect((await loaded).status()).toBe(200)
    await expect(page.getByTestId('replay-event-detail')).toBeVisible()
  }
  await openReplay()
  const play = page.getByTestId('replay-play')
  const cursor = page.locator('.replay-controls__slider span').first()
  for (let visit = 0; visit < 2; visit += 1) {
    await expect(play).toHaveText('播放')
    await expect(cursor).toHaveText('00:00:00')
    await play.click()
    await expect(play).toHaveText('暂停')
    await expect(cursor).not.toHaveText('00:00:00', { timeout: 4_000 })
    await page.getByRole('link', { name: '场景配置', exact: true }).click()
    await page.waitForURL('**/scenarios')
    const requestsAfterLeaving = replayRequests.length
    await expect(page.getByTestId('scene-table')).toBeVisible()
    expect(replayRequests).toHaveLength(requestsAfterLeaving)
    await openReplay()
  }
  await expect(play).toHaveText('播放')
  await play.click()
  await expect(cursor).not.toHaveText('00:00:00', { timeout: 4_000 })
  await play.click()
  await expect(play).toHaveText('播放')
  const pausedAt = await cursor.textContent()
  await page.waitForTimeout(1_100)
  await expect(cursor).toHaveText(pausedAt!)
  expect(replayRequests).toEqual(Array(3).fill('/api/v1/replays/local-file'))
  expect(audit.errors).toEqual([])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('P6 未配置和损坏的本地回放只提示异常，不加载演示数据，重试可恢复', async ({ page, request }) => {
  const audit = auditBrowser(page)
  await resetMock(request)
  await login(page)
  const replayRequests: string[] = []
  page.on('request', (outgoing) => {
    if (new URL(page.url()).pathname !== '/replays') return
    const path = new URL(outgoing.url()).pathname
    if (path.startsWith('/api/v1/replays') || path.includes('/frames/') || path.endsWith('/events')) replayRequests.push(path)
  })
  let data: unknown = null
  await page.route('**/api/v1/replays/local-file', (route) => route.fulfill({ json: { ok: true, data } }))
  await page.getByRole('link', { name: '历史回放', exact: true }).click()
  await expect(page.getByText('暂无本地回放数据，请配置数据文件后重新加载。')).toBeVisible()
  await expect(page.getByTestId('replay-play')).toHaveCount(0)
  expect(replayRequests).toEqual(['/api/v1/replays/local-file'])

  data = { ...FILE_REPLAY, durationS: -1 }
  await page.locator('.replays-page__header').getByRole('button', { name: '重新加载' }).click()
  await expect(page.getByText('回放数据损坏', { exact: true })).toBeVisible()
  await expect(page.getByText('历史回放数据格式不正确。')).toBeVisible()
  await expect(page.getByTestId('replay-play')).toHaveCount(0)

  data = FILE_REPLAY
  await page.locator('.el-result').getByRole('button', { name: '重新加载' }).click()
  await expect(page.getByTestId('replay-play')).toBeVisible()
  await expect(page.getByText('F-00042')).toHaveCount(0)
  expect(replayRequests).toEqual(Array(3).fill('/api/v1/replays/local-file'))
  expect(audit.errors).toEqual([])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})
