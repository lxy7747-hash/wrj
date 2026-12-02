import { expect, test, type APIRequestContext, type Page, type Response } from '@playwright/test'
import { APP_CONFIG } from '../../src/config/app.config'
import { INFORMATION_NODE_LIMIT, INFORMATION_NODE_TYPE_LIMITS, isBusinessInformationNodeType } from '../../src/features/scenarios/scenario-validation'
import { RAIN_RATE_MAX } from '../../src/features/scenarios/link-calc-defaults'
import type { ApiSuccess, ConfirmationContext, DetectionEvent, ScenarioConfig, ScenarioDraft, ScenarioTemplate, SwitchEvent, TelemetryFrame } from '../../src/contracts/domain-models'

const DEFAULT_LOGIN_PASSWORD = '123456'
const AUTH_SESSION_KEY = 'wrj.auth.principal'
const E2E_ENV = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {}
const MOCK_ORIGIN = E2E_ENV.E2E_MOCK_ORIGIN ?? 'http://127.0.0.1:4173'
const UI_ORIGIN = E2E_ENV.E2E_UI_ORIGIN ?? 'http://127.0.0.1:5173'
const SCENARIO_PATH = '/api/v1/scenarios/SCN-001'

// 隔离 E2E：浏览器 UI 跑在独立端口，但后端 loopback 策略只接受 5173 Origin。
// 仅在设置了 E2E_MOCK_ORIGIN 时，把 /api 请求转发到隔离 mock 并改写 Origin=5173（与 report-filter 用例一致）。
const ISOLATED_E2E = E2E_ENV.E2E_MOCK_ORIGIN !== undefined
const isMockBrowserOrigin = (url: URL): boolean => url.origin === MOCK_ORIGIN || (ISOLATED_E2E && url.origin === 'http://127.0.0.1:4173')
test.beforeEach(async ({ page }) => {
  if (!ISOLATED_E2E) return
  await page.route('**/api/v1/**', async route => {
    const url = new URL(route.request().url())
    const response = await route.fetch({ url: `${MOCK_ORIGIN}${url.pathname}${url.search}`, headers: { ...route.request().headers(), origin: 'http://127.0.0.1:5173' } })
    await route.fulfill({ response, headers: { ...response.headers(), 'access-control-allow-origin': new URL(page.url()).origin } })
  })
  await page.routeWebSocket('**/ws/v1', ws => { ws.onMessage(() => {}) })
})

interface ConsoleAudit {
  errors: string[]
  errorUrls: string[]
  http404s: string[]
  nonLoopbackHosts: Set<string>
}

interface WorkspaceRoute {
  path: string
  navLabel: string
  title: string
  titleRole?: 'heading' | 'region'
  hidden?: boolean
}

const SHARED_WORKSPACE_ROUTES: readonly WorkspaceRoute[] = [
  { path: '/situation', navLabel: '态势主界面', title: '态势主界面' },
  { path: '/scenarios', navLabel: '场景配置', title: '场景配置', titleRole: 'region' },
  { path: '/reports', navLabel: '评估报表', title: '评估报表', titleRole: 'region', hidden: !APP_CONFIG.showReports },
  { path: '/replays', navLabel: '历史回放', title: '历史回放' },
  { path: '/blueprint', navLabel: '能力与追踪', title: '能力蓝图', hidden: true },
]

const ADMIN_WORKSPACE_ROUTE: WorkspaceRoute = {
  path: '/admin',
  navLabel: '系统管理',
  title: '账号管理',
  titleRole: 'region',
}

const OPERATOR_SYSTEM_ROUTE: WorkspaceRoute = {
  path: '/admin/data-exchange',
  navLabel: '系统管理',
  title: '数据交换与接口',
  hidden: !APP_CONFIG.systemManagement.showDataExchange,
}

const PROTECTED_WORKSPACE_PATHS = [
  ...SHARED_WORKSPACE_ROUTES.map((route) => route.path),
  ADMIN_WORKSPACE_ROUTE.path,
  OPERATOR_SYSTEM_ROUTE.path,
  '/traceability',
  '/interactions',
] as const

function auditConsole(page: Page): ConsoleAudit {
  const audit: ConsoleAudit = { errors: [], errorUrls: [], http404s: [], nonLoopbackHosts: new Set() }

  page.on('console', (message) => {
    if (message.type() === 'error') {
      const text = message.text()
      // 隔离 E2E 用 stub WebSocket，页面卸载时的良性发送告警不作为产品错误计入。
      if (ISOLATED_E2E && text.includes('WebSocket is already in CLOSING or CLOSED state')) return
      audit.errors.push(text)
      audit.errorUrls.push(message.location().url)
    }
  })
  page.on('pageerror', (error) => {
    const text = String(error)
    if (ISOLATED_E2E && text.includes('WebSocket is already in CLOSING or CLOSED state')) return
    audit.errors.push(text)
  })
  page.on('response', (response) => {
    if (response.status() === 404) {
      audit.http404s.push(response.url())
    }
  })
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.protocol !== 'data:' && url.hostname !== '127.0.0.1') {
      audit.nonLoopbackHosts.add(url.hostname)
    }
  })

  return audit
}

// 428 取消确认；200 核对纯 Mock 明确拒绝 TXT 写入，不伪造落盘成功。
async function saveAndCancelPreview(page: Page): Promise<void> {
  const writes: Response[] = []
  const onResponse = (response: Response) => {
    const url = new URL(response.url())
    if (response.request().method() === 'POST' && isMockBrowserOrigin(url) && /^\/api\/v1\/scripts\/[^/]+\/local-file$/.test(url.pathname)) writes.push(response)
  }
  page.on('response', onResponse)
  try {
    const required = page.waitForResponse(response => {
      const url = new URL(response.url())
      return response.request().method() === 'POST' && isMockBrowserOrigin(url) && url.pathname === '/api/v1/scripts/preview'
    })
    await page.getByTestId('save-scenario').click()
    const preview = await required
    expect([200, 428]).toContain(preview.status())
    if (preview.status() === 428) {
      const dialog = page.getByRole('dialog', { name: '脚本预览警告', exact: true })
      await expect(dialog).toContainText('场景存在校验警告，生成脚本前需要一次性确认。')
      await dialog.getByRole('button', { name: '取消', exact: true }).click()
      await expect(dialog).toBeHidden()
    } else {
      const script = (await preview.json()).data
      await expect.poll(() => writes.length).toBe(1)
      expect(new URL(writes[0]!.url()).pathname).toBe(`/api/v1/scripts/${encodeURIComponent(script.scriptId)}/local-file`)
      expect(writes[0]!.status()).toBe(503)
      expect(await writes[0]!.json()).toMatchObject({ ok: false, error: { code: 'START_FAILED', message: '当前为纯 Mock 服务，未启用本机 TXT 写入。' } })
      await expect(page.getByRole('dialog', { name: '脚本预览警告', exact: true })).toBeHidden()
      await expect(page.locator('.el-message--error').last()).toContainText('场景配置已保存，但 TXT 写入未完成。')
    }
    await expect(page.getByTestId('save-scenario')).toBeEnabled()
  } finally { page.off('response', onResponse) }
}

function expectMockSaveErrors(audit: ConsoleAudit, count: number): void {
  expect(audit.errors).toHaveLength(count)
  expect(audit.errorUrls).toHaveLength(count)
  audit.errors.forEach((error, index) => {
    const url = new URL(audit.errorUrls[index]!)
    expect(isMockBrowserOrigin(url)).toBe(true)
    if (url.pathname === '/api/v1/scripts/preview') {
      expect(error).toBe('Failed to load resource: the server responded with a status of 428 (Precondition Required)')
    } else {
      expect(url.pathname).toMatch(/^\/api\/v1\/scripts\/[^/]+\/local-file$/)
      expect(error).toBe('Failed to load resource: the server responded with a status of 503 (Service Unavailable)')
    }
  })
}

/**
 * 通过可见表单登录有效固定用户并校验传输请求。
 *
 * @param page - 用于导航、表单输入、请求捕获和存储检查的 Playwright 页面。
 * @param username - 要认证的有效 ADMIN 或 OPERATOR 固定用户名。
 * @returns 导航到态势工作区并完成安全存储校验后无返回值。
 * @remarks 会执行浏览器导航和一次登录网络请求，断言仅 sessionStorage 保存必要身份投影。
 */
async function loginAs(page: Page, username: 'admin' | 'operator'): Promise<void> {
  await page.goto('/login')
  await page.getByTestId('login-username').fill(username)
  await page.getByTestId('login-password').fill(DEFAULT_LOGIN_PASSWORD)
  const loginRequest = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/v1/auth/login')
  await page.getByTestId('login-submit').click()
  expect((await loginRequest).postDataJSON()).toEqual({ username, passwordFixture: DEFAULT_LOGIN_PASSWORD })
  await page.waitForURL('**/situation')
  const storage = await page.evaluate((sessionKey) => ({
    localStorage: { ...localStorage },
    sessionKeys: Object.keys(sessionStorage),
    serializedPrincipal: sessionStorage.getItem(sessionKey),
  }), AUTH_SESSION_KEY)
  expect(storage.localStorage).toEqual({})
  expect(storage.sessionKeys).toEqual([AUTH_SESSION_KEY])
  expect(storage.serializedPrincipal).not.toBeNull()
  const principal = JSON.parse(storage.serializedPrincipal ?? '{}') as Record<string, unknown>
  expect(Object.keys(principal).sort()).toEqual(['displayName', 'permissions', 'role', 'userId', 'username'])
  expect(principal).toMatchObject({
    username,
    role: username === 'admin' ? 'ADMIN' : 'OPERATOR',
  })
  expect(principal.permissions).toEqual(expect.any(Array))
  expect(storage.serializedPrincipal).not.toContain(DEFAULT_LOGIN_PASSWORD)
  expect(storage.serializedPrincipal).not.toContain('password')
  expect(storage.serializedPrincipal).not.toContain('passwordFixture')
  expect(storage.serializedPrincipal).not.toContain('token')
  expect(await page.context().cookies()).toEqual([])
}

async function openInteractions(page: Page): Promise<void> {
  // 一级菜单已隐藏，直接访问保留的蓝图路由，再验证二级导航。
  await page.goto('/blueprint')
  await page.getByRole('menuitem', { name: '感知、干扰与选路', exact: true }).click()
  await page.waitForURL('**/interactions')
}

/**
 * 可见页面通过菜单进入，隐藏页面验证入口不存在后直接访问，保留全部路由覆盖。
 * @param page 已登录的浏览器页面。
 * @param route 目标路由、菜单名称及页面断言信息。
 * @returns 导航和页面检查完成后无返回值。
 */
async function visitWorkspaceRoute(page: Page, route: WorkspaceRoute): Promise<void> {
  const navigation = page.getByRole('navigation', { name: '主导航' })
  const link = navigation.getByRole('link', { name: route.navLabel, exact: true })

  if (route.hidden) {
    await expect(link).toHaveCount(0)
    await page.goto(route.path)
  } else {
    await link.click()
  }
  await page.waitForURL((url) => url.pathname === route.path)

  expect(new URL(page.url()).pathname).toBe(route.path)
  await expect(page.locator('.app-shell')).toBeVisible()
  await expect(navigation).toBeVisible()
  await expect(page.getByTestId('identity-panel')).toBeVisible()
  if (route.path === '/replays') {
    await expect(page.getByText('暂无本地回放数据，请配置数据文件后重新加载。', { exact: true })).toBeVisible()
    await expect(page.getByTestId('replay-timeline')).toHaveCount(0)
    await expect(page.locator('#replays-title')).toHaveCount(0)
  } else {
    await expect(page.getByRole(route.titleRole ?? 'heading', { name: route.title, exact: true })).toBeVisible()
  }
  if (!route.hidden) await expect(link).toHaveAttribute('aria-current', 'page')
}

async function resetMock(request: APIRequestContext): Promise<void> {
  const response = await request.post(`${MOCK_ORIGIN}/api/v1/reset`, {
    headers: { Origin: UI_ORIGIN, 'X-Demo-Role': 'ADMIN' },
    data: { confirm: true },
  })
  expect(response.status()).toBe(200)
}

const SIMULATION_COMMAND_PATH = /^\/api\/v1\/simulations\/RUN-\d{3}\/commands$/

async function loadScenarioDraft(request: APIRequestContext): Promise<ScenarioDraft> {
  const response = await request.get(`${MOCK_ORIGIN}${SCENARIO_PATH}`, {
    headers: { Origin: UI_ORIGIN, 'X-Demo-Role': 'OPERATOR' },
  })
  expect(response.status()).toBe(200)
  return ((await response.json()) as ApiSuccess<ScenarioDraft>).data
}

test.beforeEach(async ({ request }) => {
  await resetMock(request)
})

test('场景列表：新建取消、复制保存、按编号编辑重载、模板创建和确认删除', async ({ page, request }) => {
  const audit = auditConsole(page)
  await loginAs(page, 'operator')
  await page.getByRole('link', { name: '场景配置', exact: true }).click()
  await expect(page.getByTestId('scene-list')).toBeVisible()
  await expect(page.getByTestId('scenario-name')).toHaveCount(0)
  const original = await loadScenarioDraft(request)
  await page.getByTestId('scene-create').click()
  await expect(page.getByTestId('scenario-name')).toHaveValue('')
  await page.getByTestId('back-scene-list').click()
  await page.getByRole('button', { name: '继续编辑', exact: true }).click()
  await expect(page.getByTestId('scenario-name')).toBeVisible()
  await page.getByTestId('back-scene-list').click()
  await page.getByRole('button', { name: '丢弃并离开', exact: true }).click()
  await page.getByTestId('scene-copy-SCN-001').click()
  await page.getByTestId('scenario-name').fill('列表复制回归')
  const createdResponse = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/scenarios')
  await saveAndCancelPreview(page)
  const created = await createdResponse
  expect(created.status()).toBe(201)
  const copied = (await created.json() as ApiSuccess<ScenarioDraft>).data
  expect(copied.config.scenario.id).not.toBe('SCN-001')
  await page.getByTestId('back-scene-list').click()
  await expect(page.getByTestId('scene-list')).toBeVisible()
  await expect(page.getByTestId('scene-table').locator('.el-table__row')).toHaveCount(2)
  await page.getByTestId(`scene-edit-${copied.config.scenario.id}`).click()
  await expect(page.getByTestId('scenario-name')).toHaveValue('列表复制回归')
  await page.getByTestId('scenario-name').fill('列表编辑回归')
  await saveAndCancelPreview(page)
  await page.getByTestId('back-scene-list').click()
  await expect(page.getByTestId('scene-list')).toBeVisible()
  await page.reload()
  await page.getByTestId(`scene-edit-${copied.config.scenario.id}`).click()
  await expect(page.getByTestId('scenario-name')).toHaveValue('列表编辑回归')
  expect(await loadScenarioDraft(request)).toEqual(original)
  await page.getByTestId('back-scene-list').click()
  await page.getByTestId('scene-from-template').click()
  await page.getByTestId('scene-template-select').click()
  await page.getByRole('option').first().click()
  await page.getByTestId('scene-template-name').fill('列表模板回归')
  await page.getByTestId('scene-template-confirm').click()
  await expect(page.getByTestId('scene-table').locator('.el-table__row')).toHaveCount(3)
  await page.getByTestId(`scene-delete-${copied.config.scenario.id}`).click()
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await expect(page.getByTestId(`scene-edit-${copied.config.scenario.id}`)).toBeVisible()
  await page.getByTestId(`scene-delete-${copied.config.scenario.id}`).click()
  await page.locator('.el-message-box').getByRole('button', { name: '删除', exact: true }).click()
  await expect(page.getByTestId('scene-table').locator('.el-table__row')).toHaveCount(2)
  await expect(page.getByTestId(`scene-edit-${copied.config.scenario.id}`)).toHaveCount(0)
  expectMockSaveErrors(audit, 2)
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('anonymous access keeps login public and redirects every protected route', async ({ page }) => {
  const audit = auditConsole(page)

  await page.goto('/login')
  await expect(page.getByTestId('login-submit')).toBeVisible()
  await expect(page.locator('.app-shell')).toHaveCount(0)

  await page.goto('/')
  await page.waitForURL('**/login')
  await expect(page.getByTestId('login-submit')).toBeVisible()
  await expect(page.locator('.app-shell')).toHaveCount(0)

  for (const path of PROTECTED_WORKSPACE_PATHS) {
    await page.goto(path)
    await page.waitForURL('**/login')
    await expect(page.getByTestId('login-submit')).toBeVisible()
    await expect(page.locator('.app-shell')).toHaveCount(0)
  }

  expect(audit.errors).toEqual([])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

for (const credentials of [
  { username: 'operator', password: 'WRONG_PASSWORD', code: 'INVALID_CREDENTIALS', status: 401, feedback: '用户名或密码错误，请重新输入。' },
  { username: 'locked', password: DEFAULT_LOGIN_PASSWORD, code: 'ACCOUNT_LOCKED', status: 423, feedback: '账号已锁定，请联系管理员。' },
] as const) {
  test(`${credentials.code} remains on the formal login form`, async ({ page }) => {
    const audit = auditConsole(page)
    await page.goto('/login')
    await page.getByTestId('login-username').fill(credentials.username)
    await page.getByTestId('login-password').fill(credentials.password)
    const loginRequest = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/v1/auth/login')

    await page.getByTestId('login-submit').click()

    expect((await loginRequest).postDataJSON()).toEqual({
      username: credentials.username,
      passwordFixture: credentials.password,
    })
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByTestId('auth-feedback')).toContainText(credentials.feedback)
    expect(audit.errors).toEqual([
      expect.stringContaining(`server responded with a status of ${credentials.status}`),
    ])
    expect(audit.http404s).toEqual([])
    expect([...audit.nonLoopbackHosts]).toEqual([])
  })
}

test('管理员可使用当前菜单并直接访问隐藏页面', async ({ page }) => {
  const audit = auditConsole(page)

  await loginAs(page, 'admin')
  await expect(page.getByRole('navigation', { name: '主导航' }).getByRole('link')).toHaveCount(4 + Number(APP_CONFIG.showReports))
  for (const route of [...SHARED_WORKSPACE_ROUTES, ADMIN_WORKSPACE_ROUTE]) {
    await visitWorkspaceRoute(page, route)
  }

  await expect(page.getByRole('complementary', { name: '系统管理导航' }).getByRole('menuitem')).toHaveText([
    ...(APP_CONFIG.systemManagement.showMasterData ? ['基础数据管理'] : []),
    '场景模板维护', '操作审计日志', '账号管理',
    ...(APP_CONFIG.systemManagement.showDatabaseBackup ? ['数据库备份 / 恢复'] : []),
    ...(APP_CONFIG.systemManagement.showSimulationData ? ['仿真数据管理'] : []),
    ...(APP_CONFIG.systemManagement.showRuntimeStatus ? ['系统运行状态'] : []),
    ...(APP_CONFIG.systemManagement.showDataExchange ? ['数据交换与接口'] : []),
  ])
  await expect(page.getByTestId('user-role-panel')).toBeVisible()
  await expect(page.getByTestId('role-permission-map')).toContainText('BUSINESS_READ')

  expect(audit.errors).toEqual([])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('P7 ADMIN maintains master data and rejects dot path identifiers', async ({ page }) => {
  const audit = auditConsole(page)
  await loginAs(page, 'admin')
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '系统管理' }).click()
  await page.goto('/admin?section=master-data&category=master')
  const panel = page.getByTestId('master-data-panel')
  await expect(panel.getByTestId('master-table')).toContainText('MW-COMM')
  await panel.getByTestId('master-create').click()
  const createDialog = page.getByRole('dialog', { name: '新增通用数据', exact: true })
  for (const dataId of ['.', '..']) {
    await createDialog.getByTestId('master-id').fill(dataId)
    await createDialog.getByTestId('master-save').click()
    await expect(createDialog.getByRole('alert')).toContainText('编号不能为 . 或 ..。')
  }
  await createDialog.getByTestId('master-id').fill('DEVICE-P7-E2E')
  await createDialog.getByTestId('master-name').fill('浏览器测试公共参数')
  await createDialog.getByRole('button', { name: '新增条目' }).click()
  await createDialog.locator('.el-select').filter({ has: page.getByRole('combobox', { name: '参数键', exact: true }) }).click()
  await page.getByRole('option', { name: '接收机噪声系数', exact: true }).click()
  await createDialog.getByRole('spinbutton', { name: '参数值', exact: true }).fill('6')
  const created = page.waitForResponse((response) => response.request().method() === 'POST'
    && new URL(response.url()).pathname === '/api/v1/admin/master-data')
  await createDialog.getByTestId('master-save').click()
  expect((await created).status()).toBe(201)
  await expect(createDialog).not.toBeVisible()
  const row = panel.getByTestId('master-table').locator('.el-table__row').filter({ hasText: 'DEVICE-P7-E2E' })
  await expect(row).toContainText('启用')
  await row.getByRole('button', { name: '编辑', exact: true }).click()
  const editDialog = page.getByRole('dialog', { name: '编辑通用数据', exact: true })
  await expect(editDialog.getByTestId('master-id')).toBeDisabled()
  await editDialog.locator('.el-switch').click()
  await expect(editDialog.getByRole('switch')).not.toBeChecked()
  const updated = page.waitForResponse((response) => response.request().method() === 'PUT'
    && new URL(response.url()).pathname === '/api/v1/admin/master-data/DEVICE-P7-E2E')
  await editDialog.getByTestId('master-save').click()
  const updateResponse = await updated
  expect(updateResponse.status()).toBe(200)
  expect(await updateResponse.json()).toMatchObject({ data: { dataId: 'DEVICE-P7-E2E', version: 2, active: false } })
  await expect(editDialog).not.toBeVisible()
  await panel.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(row).toContainText('停用')
  await expect(row.locator('td').nth(3)).toHaveText('2')
  await row.getByRole('button', { name: '删除', exact: true }).click()
  const deleted = page.waitForResponse((response) => response.request().method() === 'DELETE'
    && new URL(response.url()).pathname === '/api/v1/admin/master-data/DEVICE-P7-E2E')
  await page.getByRole('dialog', { name: '删除通用数据', exact: true }).getByRole('button', { name: '确认删除', exact: true }).click()
  expect((await deleted).status()).toBe(200)
  await expect(row).toHaveCount(0)
  expect(audit.errors).toEqual([])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('P7 ADMIN restores backups and opens archives without the removed scenario operations', async ({ page }) => {
  const audit = auditConsole(page)
  await loginAs(page, 'admin')
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '系统管理' }).click()
  await page.goto('/admin?section=database-backup')
  const panel = page.getByTestId('backup-panel')
  await expect(panel.getByTestId('backup-table')).toContainText('PREBACKUP-002')
  await panel.getByTestId('backup-create').click()
  const backedUp = page.waitForResponse((response) => response.request().method() === 'POST'
    && new URL(response.url()).pathname === '/api/v1/admin/backup')
  await page.getByRole('dialog', { name: '创建备份', exact: true }).getByRole('button', { name: '确认执行' }).click()
  expect((await backedUp).status()).toBe(200)
  await expect(panel.getByTestId('backup-table')).toContainText('BACKUP-P7-001')

  for (const [backupId, result, integrityValid, rolledBack] of [
    ['PREBACKUP-002', 'SUCCESS', true, false],
    ['BACKUP-CORRUPT-001', 'FAILURE', false, false],
    ['BACKUP-ROLLBACK-001', 'FAILURE', true, true],
  ] as const) {
    await panel.getByTestId('backup-table').locator('.el-table__row').filter({ hasText: backupId })
      .getByRole('button', { name: '恢复', exact: true }).click()
    const restoreDialog = page.getByRole('dialog', { name: '恢复备份', exact: true })
    await expect(restoreDialog).toContainText('备份名称：历史备份')
    await expect(restoreDialog).toContainText('创建时间：2026-08-06 18:08:00')
    await expect(restoreDialog).toContainText('恢复范围：场景、模板、账号、角色权限、历史归档和运行配置')
    const restored = page.waitForResponse((response) => response.request().method() === 'POST'
      && new URL(response.url()).pathname === '/api/v1/admin/restore')
    await restoreDialog.getByRole('button', { name: '确认执行' }).click()
    const restoreResponse = await restored
    expect(restoreResponse.request().postDataJSON()).toMatchObject({ operation: 'RESTORE', backupId })
    expect(restoreResponse.status()).toBe(200)
    expect(await restoreResponse.json()).toMatchObject({ data: { result, integrityValid, rolledBack, generated: false } })
    await expect(panel.getByTestId('restore-result')).toContainText(result === 'SUCCESS' ? '成功' : rolledBack ? '已回滚' : '失败，恢复未开始')
  }

  await expect(panel.getByTestId('full-config-export')).toHaveCount(0)
  await page.getByRole('link', { name: '场景配置', exact: true }).click()
  await page.getByTestId('scene-edit-SCN-001').click()
  await expect(page.getByTestId('open-scenario-operations')).toHaveCount(0)
  await expect(page.getByTestId('scenario-config-export')).toHaveCount(0)

  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '系统管理' }).click()
  await page.goto('/admin?section=simulation-data')
  const archive = page.getByTestId('archive-panel')
  // 纯 Mock 没有真实归档存储，不再把 ARCH-001 当作真实运行数据。
  await expect(archive.getByTestId('archive-table')).toContainText('暂无数据')
  await expect(archive.getByTestId('archive-create')).toBeVisible()
  expect(audit.errors).toEqual([])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('P7 ADMIN filters and confirms audit export while OPERATOR remains denied', async ({ page }) => {
  const audit = auditConsole(page)
  await loginAs(page, 'admin')
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '系统管理' }).click()
  await page.getByRole('menuitem', { name: '操作审计日志' }).click()
  await page.waitForURL('**/admin?section=audit-logs')
  await expect(page.getByRole('heading', { name: '操作审计日志' })).toBeVisible()
  await expect(page.getByTestId('audit-table')).toContainText('修改阈值')

  await page.getByRole('textbox', { name: '用户' }).fill('admin')
  await page.getByRole('textbox', { name: '模块' }).fill('SCENARIO_CONFIGURATION')
  const filteredResponse = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return response.request().method() === 'GET'
      && url.pathname === '/api/v1/admin/audit'
      && url.searchParams.get('actor') === 'admin'
      && url.searchParams.get('module') === 'SCENARIO_CONFIGURATION'
  })
  await page.getByRole('button', { name: '查询' }).click()
  expect((await filteredResponse).status()).toBe(200)
  await expect(page.getByTestId('audit-table')).toContainText('场景配置')

  // 修改后不点查询，导出仍使用发起时的新条件，不复用旧列表。
  await page.getByRole('textbox', { name: '模块' }).fill('AUTHENTICATION')

  const confirmationCreated = page.waitForResponse((response) => response.request().method() === 'POST'
    && new URL(response.url()).pathname === '/api/v1/confirmations')
  await page.getByRole('button', { name: '导出日志' }).click()
  expect((await confirmationCreated).status()).toBe(201)
  await expect(page.getByRole('dialog', { name: '确认导出审计日志' })).toBeVisible()

  const confirmationAccepted = page.waitForResponse((response) => response.request().method() === 'POST'
    && /^\/api\/v1\/confirmations\/[^/]+$/.test(new URL(response.url()).pathname))
  const exported = page.waitForResponse((response) => response.request().method() === 'POST'
    && new URL(response.url()).pathname === '/api/v1/admin/audit/export')
  const downloading = page.waitForEvent('download')
  await page.getByTestId('confirm-audit-export').click()
  expect((await confirmationAccepted).status()).toBe(200)
  const exportResponse = await exported
  expect(exportResponse.status()).toBe(200)
  expect(exportResponse.request().postDataJSON().module).toBe('AUTHENTICATION')
  const file = (await exportResponse.json()).data
  const download = await downloading
  expect(download.suggestedFilename()).toBe(file.fileName)
  expect(await download.failure()).toBeNull()
  const stream = await download.createReadStream()
  const decoder = new TextDecoder()
  let text = ''
  for await (const chunk of stream!) text += decoder.decode(chunk, { stream: true })
  text += decoder.decode()
  expect(text).toBe(file.content)
  expect(text).toContain('登录')
  expect(text).not.toContain('修改阈值')
  expect(text).toContain('未加密')
  expect(file.recordCount).toBeGreaterThan(0)
  await expect(page.getByTestId('audit-export-status')).toContainText('内部使用')
  await expect(page.getByTestId('audit-export-status')).toContainText('内部使用 · admin · AUDIT-LOG')
  await expect(page.getByTestId('audit-export-status')).toContainText('2026-08-06 16:00:00')

  await page.getByTestId('logout').click()
  await loginAs(page, 'operator')
  await page.goto('/admin?section=audit-logs')
  await page.waitForURL('**/blueprint')
  await expect(page.getByTestId('route-denial')).toContainText('PERMISSION_DENIED')

  expect(audit.errors).toEqual([])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('session identity survives reload and logout stays anonymous after reload', async ({ page }) => {
  const audit = auditConsole(page)

  await loginAs(page, 'operator')
  await page.reload()
  await page.waitForURL('**/situation')
  await expect(page.getByRole('heading', { name: '态势主界面' })).toBeVisible()
  await expect(page.getByTestId('identity-username')).toContainText('operator')

  await page.getByTestId('logout').click()
  await page.waitForURL('**/login')
  await page.reload()
  await page.waitForURL('**/login')
  await expect(page.getByTestId('login-submit')).toBeVisible()
  expect(await page.evaluate(() => ({
    localStorage: { ...localStorage },
    sessionStorage: { ...sessionStorage },
  }))).toEqual({ localStorage: {}, sessionStorage: {} })
  expect(await page.context().cookies()).toEqual([])

  expect(audit.errors).toEqual([])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('操作员可使用当前菜单和隐藏页面且禁止越权访问', async ({ page }) => {
  const audit = auditConsole(page)

  await loginAs(page, 'operator')
  await expect(page.getByRole('navigation', { name: '主导航' }).getByRole('link')).toHaveCount(3 + Number(APP_CONFIG.showReports) + Number(APP_CONFIG.systemManagement.showDataExchange))
  await expect(page.getByRole('link', { name: '需求追踪矩阵', exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: '弹窗交互', exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: '登录页', exact: true })).toHaveCount(0)
  for (const route of [...SHARED_WORKSPACE_ROUTES, OPERATOR_SYSTEM_ROUTE]) {
    await visitWorkspaceRoute(page, route)
  }
  if (APP_CONFIG.systemManagement.showDataExchange) {
    await expect(page.getByRole('complementary', { name: '系统管理导航' }).getByRole('menuitem')).toHaveText(['数据交换与接口'])
  } else {
    await expect(page.getByRole('complementary', { name: '系统管理导航' })).toHaveCount(0)
  }

  await page.evaluate(() => {
    window.history.pushState({}, '', '/admin')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  await page.waitForURL('**/blueprint')

  await expect(page.getByTestId('route-denial')).toContainText('PERMISSION_DENIED')

  expect(audit.errors).toEqual([])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('P5 OPERATOR validates data exchange and seven interface contracts', async ({ page }) => {
  const audit = auditConsole(page)
  await loginAs(page, 'operator')
  await page.goto('/admin/data-exchange')
  await page.waitForURL('**/admin/data-exchange')

  await expect(page.getByTestId('exchange-monitor')).toBeVisible()
  await expect(page.locator('.monitor-status')).toHaveCount(6)
  await page.getByTestId('open-exchange-tools').click()

  const csvCard = page.getByTestId('csv-contract-card')
  await expect(csvCard).toBeVisible()
  await csvCard.getByRole('button', { name: '加载合同示例' }).click()
  await csvCard.getByRole('button', { name: '校验 CSV' }).click()
  await expect(csvCard).toContainText('CSV 合同校验通过，共 1 行数据')
  await expect(csvCard).toContainText('目标文件：未改变')

  const jsonCard = page.getByTestId('scenario-json-panel')
  const scenarioResponse = page.waitForResponse((response) => new URL(response.url()).pathname === SCENARIO_PATH)
  await jsonCard.getByRole('button', { name: '加载当前场景' }).click()
  expect((await scenarioResponse).status()).toBe(200)
  await jsonCard.getByRole('button', { name: '解析 JSON' }).click()
  await expect(jsonCard).toContainText('场景 JSON 解析通过')
  await expect(jsonCard).toContainText('SCN-001')

  const websocketCard = page.getByTestId('websocket-contract-card')
  await websocketCard.getByRole('button', { name: '连接通道' }).click()
  await expect(websocketCard).toContainText('已订阅')
  await expect(websocketCard).toContainText('F-00042')
  await expect(websocketCard.locator('.el-table__row')).toHaveCount(5)

  const processCard = page.getByTestId('process-contract-card')
  await processCard.getByRole('button', { name: '检查进程管理合同' }).click()
  await expect(processCard).toContainText('已退出')
  await expect(processCard).toContainText('资源释放已释放')
  await expect(processCard).toContainText('真实进程未启动')

  const interfaceTable = page.getByTestId('interface-contract-table')
  await expect(interfaceTable.locator('.interface-item')).toHaveCount(7)
  await expect(interfaceTable).toContainText('3 类外部 + 4 类内部')
  expect(audit.errors).toEqual([])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('P3-3 OPERATOR reads the F-00042 same-frame link calculation contract', async ({ page }) => {
  const audit = auditConsole(page)

  await loginAs(page, 'operator')
  const frameResponse = page.waitForResponse((response) => (
    response.request().method() === 'GET'
      && new URL(response.url()).pathname === '/api/v1/simulations/RUN-001/frames/F-00042'
  ))
  await page.goto('/blueprint')
  expect((await frameResponse).status()).toBe(200)

  const contract = page.getByTestId('link-calculator-contract')
  await expect(contract).toBeVisible()
  await expect(contract.getByTestId('link-contract-state')).toContainText('同帧通过')
  await expect(contract).toContainText('F-00042')
  await expect(contract).toContainText('L-MW-01')
  await expect(contract).toContainText('高空前出中继节点')
  await expect(contract).toContainText('后方指挥节点')
  await expect(contract).toContainText('CMD-01')
  await expect(contract).toContainText('4500 MHz')
  await expect(contract).toContainText('3.2e-7')

  expect(audit.errors).toEqual([])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('P3-4 OPERATOR verifies the F-00042 composite propagation loss example', async ({ page }) => {
  const audit = auditConsole(page)

  await loginAs(page, 'operator')
  const frameResponse = page.waitForResponse((response) => (
    response.request().method() === 'GET'
      && new URL(response.url()).pathname === '/api/v1/simulations/RUN-001/frames/F-00042'
  ))
  await openInteractions(page)
  expect((await frameResponse).status()).toBe(200)

  const example = page.getByTestId('composite-loss-example')
  await expect(example).toBeVisible()
  await expect(example.getByTestId('composite-loss-state')).toContainText('算例通过')
  await expect(example).toContainText('120 + 12 + 5 + 5.5 = 142.5 dB')
  await expect(example).toContainText('COMPOSITE-LOSS-1.0')
  await expect(example).toContainText('F-00042 @ 42 s')

  expect(audit.errors).toEqual([])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('P3-5 OPERATOR verifies the F-00042 SNR and BER calculation evidence', async ({ page }) => {
  const audit = auditConsole(page)

  await loginAs(page, 'operator')
  const frameResponse = page.waitForResponse((response) => (
    response.request().method() === 'GET'
      && new URL(response.url()).pathname === '/api/v1/simulations/RUN-001/frames/F-00042'
  ))
  await openInteractions(page)
  expect((await frameResponse).status()).toBe(200)

  const example = page.getByTestId('snr-ber-example')
  await expect(example).toBeVisible()
  await expect(example.getByTestId('snr-ber-state')).toContainText('算例通过')
  await expect(example).toContainText('-84 dBm')
  await expect(example).toContainText('-104 dBm')
  await expect(example).toContainText('18.62 dB')
  await expect(example).toContainText('3.2e-7')
  await expect(example).toContainText('QPSK')
  await expect(example).toContainText('SNBER-1.2')

  expect(audit.errors).toEqual([])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('P4-1 OPERATOR reads ESM configuration and one deduplicated detection', async ({ page }) => {
  const audit = auditConsole(page)

  await loginAs(page, 'operator')
  await openInteractions(page)

  const panel = page.getByTestId('esm-sensor-panel')
  await expect(panel).toBeVisible()
  await expect(panel.getByTestId('esm-state')).toContainText('已发现')
  await expect(panel).toContainText('ESM-01')
  await expect(panel).toContainText('2000–5000 MHz')
  await expect(panel).toContainText('150 km')
  await expect(panel).toContainText('高空前出中继节点（UAV-01）')
  await expect(panel).toContainText('95%')
  await expect(panel).toContainText('42 s')
  // 整改11 后去重以“去重键”呈现，不再使用旧文案“重复侦测事件已忽略”。
  await expect(panel).toContainText('去重键DET-042')

  expect(audit.errors).toEqual([])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('P4-2 OPERATOR executes RF jammer control and sees the effective frame', async ({ page }) => {
  const audit = auditConsole(page)

  await loginAs(page, 'operator')
  await openInteractions(page)

  const panel = page.getByTestId('rf-jammer-panel')
  await expect(panel).toBeVisible()
  await expect(panel).toContainText('2180–2220 MHz')
  // 默认功率 72 W 作为“默认值非上限”的历史回显仍可见。
  await expect(panel).toContainText('72 W')
  // 整改07：72 W 超出 -10～30 dBm 受控档位，先选择合法档位 +30 dBm（1 W）再执行。
  await panel.getByTestId('rf-power-dbm').click()
  await page.getByRole('option', { name: /30 dBm/ }).first().click()
  const commandResponse = page.waitForResponse((response) => (
    response.request().method() === 'POST'
      && new URL(response.url()).pathname === '/api/v1/tasks/TASK-001/jammers/JAM-WB-01-TX/commands'
  ))
  await panel.getByRole('button', { name: '执行命令' }).click()
  const command = await commandResponse
  expect(command.status()).toBe(200)
  expect(command.request().postDataJSON()).toMatchObject({ direction: 0, duration: 1, power: 1 })

  await expect(panel.getByTestId('rf-state')).toContainText('命令已发送')
  // 整改08：本地投影/校验来源明示，真实设备执行未接入。
  await expect(panel).toContainText('本地校验通过（未接入真实执行）')
  await expect(panel.getByTestId('rf-result-source')).toContainText('真实设备执行未接入')
  await expect(panel).toContainText('1 W / 2200 MHz / 1 s')
  expect(audit.errors).toEqual([])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('P4-3～P4-7 OPERATOR completes closed-loop, synchronization, routing and switch review', async ({ page }) => {
  const audit = auditConsole(page)
  await loginAs(page, 'operator')
  await openInteractions(page)

  const closedLoop = page.getByTestId('closed-loop-panel')
  const firstLoop = page.waitForResponse((response) => response.request().method() === 'POST'
    && new URL(response.url()).pathname === '/api/v1/simulations/RUN-001/events')
  await closedLoop.getByRole('button', { name: '执行闭环' }).click()
  expect((await firstLoop).status()).toBe(200)
  await expect(closedLoop.getByTestId('closed-loop-state')).toContainText('闭环完成')
  await expect(closedLoop).toContainText('DET-042 · F-00042')
  await expect(closedLoop).toContainText('L-DL-03 · 劣化')

  const duplicateLoop = page.waitForResponse((response) => response.request().method() === 'POST'
    && new URL(response.url()).pathname === '/api/v1/simulations/RUN-001/events')
  await closedLoop.getByRole('button', { name: '执行闭环' }).click()
  expect((await duplicateLoop).status()).toBe(409)
  await expect(closedLoop).toContainText('同一目标同一帧已完成闭环处理。')

  const synchronization = page.getByTestId('jammer-sync-panel')
  // 整改07：默认 72 W 超出受控档位，先选合法 +30 dBm（1 W）再同步。
  await synchronization.getByTestId('jammer-sync-power-dbm').click()
  await page.getByRole('option', { name: /30 dBm/ }).first().click()
  const syncResponse = page.waitForResponse((response) => response.request().method() === 'POST'
    && new URL(response.url()).pathname === '/api/v1/tasks/TASK-001/jammers/JAM-WB-01-TX/parameters')
  await synchronization.getByRole('button', { name: '同步参数' }).click()
  const synchronized = await syncResponse
  expect(synchronized.status()).toBe(200)
  expect(synchronized.request().postDataJSON()).toMatchObject({ parameters: { direction: 0, duration: 1, power: 1 } })
  await expect(synchronization.getByTestId('jammer-sync-state')).toContainText('本地已接受')
  await expect(synchronization).toContainText('v5')
  await expect(synchronization).toContainText('F-00042')

  const forward = page.getByTestId('forward-route-ranking')
  const reverse = page.getByTestId('reverse-route-ranking')
  await expect(forward).toContainText('L-MW-01')
  await expect(forward).toContainText('干扰影响最小')
  await expect(reverse).toContainText('L-LASER-04')
  await expect(reverse).toContainText('链路不可用或未连通')

  const switches = page.getByTestId('switch-decision-panel')
  await expect(switches).toContainText('接受 1')
  await expect(switches).toContainText('拒绝 1')
  await expect(switches).toContainText('切换冷却期未结束')
  expect(audit.errors).toEqual([
    'Failed to load resource: the server responded with a status of 409 (Conflict)',
  ])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('P3-6 OPERATOR reads the controlled L-DL-03 state evidence', async ({ page }) => {
  const audit = auditConsole(page)
  const frameResponse = page.waitForResponse((response) => (
    response.request().method() === 'GET'
      && new URL(response.url()).pathname === '/api/v1/simulations/RUN-001/frames/F-00042'
  ))

  await loginAs(page, 'operator')
  expect((await frameResponse).status()).toBe(200)

  const telemetryPanel = page.getByLabel('链路、干扰与事件', { exact: true })
  const degradedLink = telemetryPanel.locator('tr[data-link-id="L-DL-03"]')
  await expect(degradedLink.locator('.link-status')).toHaveText('劣化')
  await degradedLink.click()

  const dialog = page.locator('.link-quality-dialog')
  await expect(dialog).toContainText('规范状态中断')
  await expect(dialog).toContainText('阈值版本LLZT-1.0')
  await expect(dialog).toContainText('稳定帧数3')
  await expect(dialog).toContainText('判定依据误码率超过阈值并满足稳定帧条件')

  expect(audit.errors).toEqual([])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('态势链路标题不再展示异常数量和候选入口', async ({ page }) => {
  const audit = auditConsole(page)
  await loginAs(page, 'operator')
  const panel = page.locator('.telemetry-panel')
  await expect(panel.locator('.telemetry-section--links .panel-heading')).toHaveText('全链路状态')
  await expect(page.getByTestId('open-link-candidates')).toHaveCount(0)
  await expect(page.locator('.link-candidate-dialog')).toHaveCount(0)
  await expect(panel.locator('.link-table tbody tr').first()).toBeVisible()
  expect(audit.errors).toEqual([])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('P3 ordinary report curves and export remain available', async ({ page }) => {
  const audit = auditConsole(page)
  // 原生布局循环是 window.error 事件，不能只依赖 pageerror 或 console。
  await page.context().addInitScript(() => {
    const warnings: string[] = []
    Object.assign(window, { reportResizeWarnings: warnings })
    window.addEventListener('error', event => {
      if (event.message.includes('ResizeObserver')) warnings.push(event.message)
    })
  })
  const expectStableLayout = async (target: Page) => {
    await target.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    expect(await target.evaluate(() => (window as unknown as { reportResizeWarnings: string[] }).reportResizeWarnings)).toEqual([])
  }
  await loginAs(page, 'operator')
  const reportList = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/reports')
  await page.goto('/reports')
  expect((await reportList).status()).toBe(200)
  await expect(page.getByRole('region', { name: '评估报表', exact: true })).toBeVisible()
  await expect(page.getByTestId('report-tabs')).toHaveAttribute('data-report-id', 'RPT-001')
  await expect(page.getByTestId('report-tabs')).toContainText('RUN-001 · 0分0秒～0分42秒')
  await page.getByRole('tab', { name: '时序曲线', exact: true }).click()
  await expect(page.getByRole('img', { name: 'L-MW-01 snrDb 时序曲线', exact: true })).toBeVisible()
  await expect(page.getByTestId('report-time-series-table').locator('.el-table__row')).toHaveCount(3)
  await expectStableLayout(page)
  for (const tab of ['汇总', '分链路', '切换事件', '干扰影响', '时序曲线', '汇总', '时序曲线']) {
    await page.getByRole('tab', { name: tab, exact: true }).click()
    await expectStableLayout(page)
  }

  const ordinaryExport = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/reports/RPT-001/export')
  await page.getByTestId('report-export').click()
  expect((await ordinaryExport).status()).toBe(200)
  await expect(page.locator('.reports-page__export-result')).toContainText('未生成文件')

  await expectStableLayout(page)

  expect(audit.errors).toEqual([])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test.describe('P2-1 scenario business loop', () => {
  test.use({ timezoneId: 'America/New_York' })

  test('OPERATOR saves Beijing time as UTC and reloads it outside UTC+8', async ({ page }) => {
    const audit = auditConsole(page)
    const putBodies: Array<Record<string, unknown>> = []
    page.on('request', (request) => {
      if (request.method() === 'PUT' && new URL(request.url()).pathname === '/api/v1/scenarios/SCN-001') {
        putBodies.push(request.postDataJSON() as Record<string, unknown>)
      }
    })

    await loginAs(page, 'operator')
    const loaded = page.waitForResponse((response) => response.request().method() === 'GET'
      && new URL(response.url()).pathname === '/api/v1/scenarios/SCN-001')
    await page.getByRole('link', { name: '场景配置', exact: true }).click()
    await page.getByTestId('scene-edit-SCN-001').click()
    expect((await loaded).status()).toBe(200)
    expect(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)).toBe('America/New_York')

    const name = page.getByTestId('scenario-name')
    const startTime = page.getByTestId('scenario-start-time').locator('input')
    const nameError = page.locator('.el-form-item').filter({ has: name })
      .getByText('场景名称为必填项，且不能超过 128 个字符。', { exact: true })
    await expect(page.getByTestId('scenario-id')).toHaveValue('SCN-001')
    await expect(page.getByText('开始时间', { exact: true })).toBeVisible()
    await expect(name).not.toHaveValue('')

    await name.fill('')
    await page.getByTestId('save-scenario').click()
    await expect(page.getByTestId('validation-panel')).toBeVisible()
    await page.getByTestId('locate-validation-issue-0').click()
    await expect(nameError).toBeVisible()
    expect(putBodies).toEqual([])

    await name.fill('跨海通联时区验证场景')
    await startTime.fill('2026-08-07 09:30')
    await startTime.press('Enter')
    await expect(nameError).toHaveCount(0)
    await expect(page.locator('.scenario-feedback')).toHaveCount(0)

    const saved = page.waitForResponse((response) => response.request().method() === 'PUT'
      && new URL(response.url()).pathname === '/api/v1/scenarios/SCN-001')
    await saveAndCancelPreview(page)
    expect((await saved).status()).toBe(200)
    expect(putBodies).toHaveLength(1)
    expect(putBodies[0]).toMatchObject({
      config: {
        scenario: {
          name: '跨海通联时区验证场景',
          startTime: '2026-08-07T01:30:00Z',
        },
      },
      uiExtensions: { jammers: expect.any(Array), sensors: expect.any(Array) },
    })

    const reloaded = page.waitForResponse((response) => response.request().method() === 'GET'
      && new URL(response.url()).pathname === '/api/v1/scenarios/SCN-001')
    await page.reload()
    await page.getByTestId('scene-edit-SCN-001').click()
    expect((await reloaded).status()).toBe(200)
    await expect(name).toHaveValue('跨海通联时区验证场景')
    await expect(startTime).toHaveValue('2026-08-07 09:30')

    expectMockSaveErrors(audit, 1)
    expect(audit.http404s).toEqual([])
    expect([...audit.nonLoopbackHosts]).toEqual([])
  })
})

test.describe('P2-2 platform and waypoint acceptance', () => {
  test('批量新增至类型上限并校验天通唯一，保存重载保持数量和部署域', async ({ page, request }) => {
    const audit = auditConsole(page)
    const baseline = await loadScenarioDraft(request)
    const satelliteIndex = baseline.config.platforms.findIndex(({ type }) => type === 'COMMUNICATION_SATELLITE')
    expect(satelliteIndex).toBeGreaterThanOrEqual(0)
    const initialAirborne = baseline.config.platforms.filter(platform => platform.type === 'AIRBORNE_MISSION_CLUSTER').length
    const quantity = Math.min(INFORMATION_NODE_LIMIT - baseline.config.platforms.filter(platform => isBusinessInformationNodeType(platform.type)).length,
      INFORMATION_NODE_TYPE_LIMITS.AIRBORNE_MISSION_CLUSTER - initialAirborne)
    await loginAs(page, 'operator')
    await page.getByRole('link', { name: '场景配置', exact: true }).click()
    await page.getByTestId('scene-edit-SCN-001').click()
    await page.getByRole('tab', { name: '节点配置' }).click()
    await page.getByTestId('add-platform').click()
    await page.getByTestId('platform-type').click()
    await page.getByRole('option', { name: '公共服务平台后方节点', exact: true }).click()
    await expect(page.getByTestId('platform-category')).toHaveValue('地面')
    await expect(page.getByTestId('apply-platform')).toBeDisabled()
    await page.getByTestId('platform-type').click()
    await page.getByRole('option', { name: '无人机集群', exact: true }).click()
    await expect(page.getByTestId('platform-category')).toHaveValue('空中')
    await expect(page.getByTestId('platform-quantity').locator('input')).toHaveAttribute('max', String(quantity))
    await page.getByTestId('platform-name').fill('E2E 批量集群')
    await page.getByTestId('platform-quantity').locator('input').fill(String(quantity))
    await page.getByTestId('platform-longitude').locator('input').fill('119.5')
    await page.getByTestId('platform-latitude').locator('input').fill('25')
    await page.getByTestId('apply-platform').click()
    const table = page.getByTestId('platform-table')
    await expect(table.getByRole('row').filter({ hasText: 'E2E 批量集群' })).toHaveCount(quantity)

    await page.getByTestId('add-platform').click()
    await page.getByTestId('platform-type').click()
    await page.getByRole('option', { name: '地面干扰设备', exact: true }).click()
    await expect(page.getByTestId('platform-category')).toHaveValue('地面')
    await expect(page.getByTestId('platform-satellite-type')).toBeHidden()
    await page.getByTestId('platform-type').click()
    await page.getByRole('option', { name: '通信卫星', exact: true }).click()
    await expect(page.getByTestId('platform-category')).toHaveValue('天基')
    await page.getByTestId('platform-satellite-type').click()
    await expect(page.getByRole('option')).toHaveText(['天通卫星'])
    await page.getByRole('option', { name: '天通卫星', exact: true }).click()
    await page.getByTestId('platform-name').fill('E2E 重复天通')
    await page.getByTestId('apply-platform').click()
    await expect(page.getByTestId('platform-dialog')).toContainText('通信卫星（天通卫星）只能配置一颗。')
    await page.getByTestId('cancel-platform').click()

    await page.getByTestId(`edit-platform-${satelliteIndex}`).click()
    await page.getByTestId('platform-name').fill('E2E 天通配置')
    await page.getByTestId('apply-platform').click()
    const savedResponse = page.waitForResponse((response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === SCENARIO_PATH)
    await saveAndCancelPreview(page)
    const saved = await savedResponse
    expect(saved.status()).toBe(200)
    const snapshot = ((await saved.json()) as ApiSuccess<ScenarioDraft>).data
    const airborne = snapshot.config.platforms.filter(({ type }) => type === 'AIRBORNE_MISSION_CLUSTER')
    expect(airborne).toHaveLength(initialAirborne + quantity)
    expect(airborne.every(({ category }) => category === 'air')).toBe(true)
    expect(snapshot.config.platforms.filter(({ type }) => type === 'REAR_COMMAND_NODE')).toHaveLength(1)
    expect(snapshot.config.platforms.filter(({ type }) => type === 'COMMUNICATION_SATELLITE')).toMatchObject([
      { id: baseline.config.platforms[satelliteIndex]!.id, name: 'E2E 天通配置', satelliteType: 'TIANTONG', category: 'space' },
    ])
    const reloadedResponse = page.waitForResponse((response) => response.request().method() === 'GET' && new URL(response.url()).pathname === SCENARIO_PATH)
    await page.reload()
    await page.getByTestId('scene-edit-SCN-001').click()
    expect(((await (await reloadedResponse).json()) as ApiSuccess<ScenarioDraft>).data).toEqual(snapshot)
    await page.getByRole('tab', { name: '节点配置' }).click()
    await expect(table.getByRole('row').filter({ hasText: 'E2E 批量集群' })).toHaveCount(quantity)
    await expect(table.getByRole('row').filter({ hasText: 'E2E 天通配置' })).toContainText('天通卫星')
    expectMockSaveErrors(audit, 1)
    expect(audit.http404s).toEqual([])
    expect([...audit.nonLoopbackHosts]).toEqual([])
  })

  test('OPERATOR adds and edits a platform waypoint, saves, and reloads it', async ({ page, request }) => {
    const audit = auditConsole(page)

    await loginAs(page, 'operator')
    const loaded = page.waitForResponse((response) => response.request().method() === 'GET'
      && new URL(response.url()).pathname === SCENARIO_PATH)
    await page.getByRole('link', { name: '场景配置', exact: true }).click()
    await page.getByTestId('scene-edit-SCN-001').click()
    expect((await loaded).status()).toBe(200)
    // 使用真实的降雨阈值警告走一次性确认，不依赖已移除的激光提示。
    await page.getByTestId('scenario-rain-rate').locator('input').fill(String(RAIN_RATE_MAX + 1))
    await page.getByRole('tab', { name: '节点配置' }).click()

    await page.getByTestId('add-platform').click()
    await page.getByTestId('platform-name').fill('E2E 新增业务节点')
    await page.getByTestId('platform-longitude').locator('input').fill('120.25')
    await page.getByTestId('platform-latitude').locator('input').fill('24.35')
    await page.getByTestId('platform-altitude').locator('input').fill('1200')
    await page.getByTestId('add-waypoint').click()
    const waypointMap = page.getByTestId('waypoint-map')
    await expect(waypointMap).toHaveClass(/leaflet-container/)
    await waypointMap.click()
    await page.getByTestId('confirm-waypoint-batch').click()
    await page.getByTestId('waypoint-longitude-0').locator('input').fill('120.5')
    await page.getByTestId('waypoint-latitude-0').locator('input').fill('24.5')
    await page.getByTestId('waypoint-altitude-0').locator('input').fill('1500')
    await page.getByTestId('waypoint-speed-0').locator('input').fill('60')
    await page.getByTestId('waypoint-arrival-0').locator('input').fill('300')
    await page.getByTestId('waypoint-heading-0').locator('input').fill('90')
    await page.getByTestId('waypoint-acceleration-0').locator('input').fill('1.5')
    const waypointScroll = page.getByTestId('waypoint-table').locator('.el-scrollbar__wrap')
    await expect.poll(() => waypointScroll.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
    await page.getByTestId('apply-platform').click()

    const addedRow = page.getByTestId('platform-table').getByRole('row').filter({ hasText: 'E2E 新增业务节点' })
    await expect(addedRow).toContainText('1')
    await addedRow.getByRole('button', { name: '编辑' }).click()
    await page.getByTestId('platform-name').fill('E2E 已编辑业务节点')
    await page.getByTestId('waypoint-longitude-0').locator('input').fill('120.75')
    await page.getByTestId('waypoint-latitude-0').locator('input').fill('24.75')
    await page.getByTestId('waypoint-altitude-0').locator('input').fill('1800')
    await page.getByTestId('waypoint-speed-0').locator('input').fill('75')
    await page.getByTestId('waypoint-arrival-0').locator('input').fill('500')
    await page.getByTestId('waypoint-heading-0').locator('input').fill('135')
    await page.getByTestId('waypoint-acceleration-0').locator('input').fill('2.5')
    await page.getByTestId('apply-platform').click()

    const savedResponse = page.waitForResponse((response) => response.request().method() === 'PUT'
      && new URL(response.url()).pathname === SCENARIO_PATH)
    await saveAndCancelPreview(page)
    const saved = await savedResponse
    expect(saved.status()).toBe(200)
    const savedDraft = ((await saved.json()) as ApiSuccess<ScenarioDraft>).data
    expect(savedDraft.revision).toBe(5)
    expect(savedDraft.config.platforms.at(-1)).toMatchObject({
      id: 'PLAT-001',
      name: 'E2E 已编辑业务节点',
      initialPosition: { longitude: 120.25, latitude: 24.35, altitude: 1200 },
      waypoints: [{ longitude: 120.75, latitude: 24.75, altitude: 1800, speed: 75, arrivalTime: 500, heading: 135, acceleration: 2.5 }],
    })

    const reloadedResponse = page.waitForResponse((response) => response.request().method() === 'GET'
      && new URL(response.url()).pathname === SCENARIO_PATH)
    await page.reload()
    await page.getByTestId('scene-edit-SCN-001').click()
    const reloaded = await reloadedResponse
    expect(reloaded.status()).toBe(200)
    const reloadedDraft = ((await reloaded.json()) as ApiSuccess<ScenarioDraft>).data
    expect(reloadedDraft).toEqual(savedDraft)
    await page.getByRole('tab', { name: '节点配置' }).click()
    const reloadedRow = page.getByTestId('platform-table').getByRole('row').filter({ hasText: 'E2E 已编辑业务节点' })
    await expect(reloadedRow).not.toContainText('PLAT-001')
    await page.getByTestId('show-scenario-ids').click()
  await expect(page.getByRole('checkbox', { name: '显示编号', exact: true })).toBeChecked()
    await expect(reloadedRow).toContainText('PLAT-001')
    await expect(reloadedRow).toContainText('1')
    await reloadedRow.getByRole('button', { name: '编辑' }).click()
    await expect(page.getByTestId('platform-longitude').locator('input')).toHaveValue('120.25')
    await expect(page.getByTestId('waypoint-longitude-0').locator('input')).toHaveValue('120.75')
    await expect(page.getByTestId('waypoint-speed-0').locator('input')).toHaveValue('75')
    await expect(page.getByTestId('waypoint-arrival-0').locator('input')).toHaveValue('500')
    await expect(page.getByTestId('waypoint-heading-0').locator('input')).toHaveValue('135')
    await expect(page.getByTestId('waypoint-acceleration-0').locator('input')).toHaveValue('2.5')

    expectMockSaveErrors(audit, 1)
    expect(audit.http404s).toEqual([])
    expect([...audit.nonLoopbackHosts]).toEqual([])
  })

  test(`real mock accepts exactly ${INFORMATION_NODE_LIMIT} information nodes and atomically rejects node ${INFORMATION_NODE_LIMIT + 1}`, async ({ request }) => {
    const baseline = await loadScenarioDraft(request)
    const limitConfig = structuredClone(baseline.config)
    const source = structuredClone(limitConfig.platforms.find(platform => platform.type === 'AIRBORNE_MISSION_CLUSTER')!)
    const remaining = INFORMATION_NODE_LIMIT - limitConfig.platforms.filter(platform => isBusinessInformationNodeType(platform.type)).length
    const airborneCount = limitConfig.platforms.filter(platform => platform.type === 'AIRBORNE_MISSION_CLUSTER').length
    expect(airborneCount + remaining).toBeLessThanOrEqual(INFORMATION_NODE_TYPE_LIMITS.AIRBORNE_MISSION_CLUSTER)
    for (let index = 0; index < remaining; index += 1) {
      limitConfig.platforms.push({
        ...structuredClone(source),
        id: `E2E-LIMIT-${String(index + 1).padStart(3, '0')}`,
        name: `E2E 容量节点 ${index + 1}`,
        linkIds: [],
        sensorIds: [],
        jammerIds: [],
      })
    }

    const acceptedResponse = await request.put(`${MOCK_ORIGIN}${SCENARIO_PATH}`, {
      headers: { Origin: UI_ORIGIN, 'X-Demo-Role': 'OPERATOR' },
      data: { config: limitConfig, uiExtensions: baseline.uiExtensions, expectedRevision: baseline.revision },
    })
    expect(acceptedResponse.status()).toBe(200)
    const acceptedDraft = ((await acceptedResponse.json()) as ApiSuccess<ScenarioDraft>).data
    expect(acceptedDraft.revision).toBe(baseline.revision + 1)
    expect(acceptedDraft.config.platforms.filter((platform) => (
      isBusinessInformationNodeType(platform.type)
    ))).toHaveLength(INFORMATION_NODE_LIMIT)
    expect(await loadScenarioDraft(request)).toEqual(acceptedDraft)

    const overLimitConfig: ScenarioConfig = structuredClone(acceptedDraft.config)
    overLimitConfig.platforms.push({
      ...structuredClone(source),
      id: 'E2E-OVER-LIMIT',
      name: `E2E 第 ${INFORMATION_NODE_LIMIT + 1} 个容量节点`,
      linkIds: [],
      sensorIds: [],
      jammerIds: [],
    })
    const rejectedResponse = await request.put(`${MOCK_ORIGIN}${SCENARIO_PATH}`, {
      headers: { Origin: UI_ORIGIN, 'X-Demo-Role': 'OPERATOR' },
      data: { config: overLimitConfig, uiExtensions: acceptedDraft.uiExtensions, expectedRevision: acceptedDraft.revision },
    })
    expect(rejectedResponse.status()).toBe(422)
    expect(await rejectedResponse.json()).toMatchObject({
      ok: false,
      error: { code: 'NODE_LIMIT_EXCEEDED', fieldPath: 'platforms' },
    })

    const afterRejection = await loadScenarioDraft(request)
    expect(afterRejection.revision).toBe(acceptedDraft.revision)
    expect(afterRejection).toEqual(acceptedDraft)
  })
})

test('P2-3 OPERATOR inherits platform ports and keeps link associations and business on reload', async ({ page, request }) => {
  const audit = auditConsole(page)
  const baseline = await loadScenarioDraft(request)
  Object.assign(baseline.config.jammers[0]!, { defaultPower: 1, bandwidth: 200 })
  // Reserve the shared microwave ports for this inherited link without changing any historical values.
  for (const link of baseline.config.links) {
    if (link.type === 'MICROWAVE') link.enabled = false
  }
  const prepared = await request.put(`${MOCK_ORIGIN}${SCENARIO_PATH}`, {
    headers: { Origin: UI_ORIGIN, 'X-Demo-Role': 'OPERATOR' },
    data: { config: baseline.config, uiExtensions: baseline.uiExtensions, expectedRevision: baseline.revision },
  })
  expect(prepared.status()).toBe(200)

  await loginAs(page, 'operator')
  const loaded = page.waitForResponse((response) => response.request().method() === 'GET'
    && new URL(response.url()).pathname === SCENARIO_PATH)
  await page.getByRole('link', { name: '场景配置', exact: true }).click()
  await page.getByTestId('scene-edit-SCN-001').click()
  expect((await loaded).status()).toBe(200)
  await page.getByTestId('show-scenario-ids').click()
  await expect(page.getByRole('checkbox', { name: '显示编号', exact: true })).toBeChecked()
  await page.getByRole('tab', { name: '链路配置' }).click()
  await page.getByTestId('open-port-parameters').click()
  await expect(page.getByTestId('port-parameters-dialog')).toBeVisible()
  await page.getByRole('tab', { name: '后方通信车', exact: true }).click()
  for (const [field, value] of [['txFrequency', '915.125'], ['txBandwidth', '5.125'], ['txPower', '42']]) {
    const input = page.getByTestId(`port-REAR_COMM_PLATFORM-microwave_link-${field}`).locator('input')
    await input.fill(value)
    await input.press('Tab')
  }
  await page.getByTestId('close-port-parameters').click()
  await expect(page.getByTestId('port-parameters-dialog')).toBeHidden()
  await page.getByTestId('add-link').click()
  await expect(page.getByTestId('link-dialog')).toBeVisible()
  await expect(page.getByTestId('link-business-fields')).toBeVisible()
  await expect(page.getByTestId('demand-direction')).toHaveCount(0)
  await page.getByTestId('demand-volume-unit').click()
  await page.getByRole('option', { name: 'MB', exact: true }).click()
  await page.getByTestId('demand-volume').locator('input').fill('3')

  const addedRow = page.getByTestId('link-table').getByRole('row').filter({ hasText: 'L-CFG-001' })
  await expect(page.getByTestId('link-port-parameters')).toContainText('后方指挥节点（CMD-01） · microwave_link')
  await expect(page.getByTestId('link-frequency')).toHaveCount(0)
  await expect(page.getByTestId('link-bandwidth')).toHaveCount(0)
  await expect(page.getByTestId('link-power')).toHaveCount(0)
  await page.getByTestId('apply-link').click()
  await expect(page.getByTestId('link-dialog')).toHaveCount(0)
  await expect(addedRow).toHaveCount(1)
  await addedRow.getByRole('button', { name: '编辑' }).click()
  await page.getByTestId('link-target').click()
  await page.getByRole('option', { name: '空中无人作业节点 U02（AIR-02）', exact: true }).click()
  await expect(page.getByTestId('link-port-parameters')).toContainText('空中无人作业节点 U02（AIR-02） · microwave_link')
  await expect(page.getByTestId('link-data-rate')).toHaveCount(0)
  await expect(page.getByTestId('link-rx-frequency')).toHaveCount(0)
  await page.getByTestId('apply-link').click()
  await expect(page.getByTestId('link-dialog')).toHaveCount(0)

  await page.getByTestId('open-port-parameters').click()
  await expect(page.getByTestId('port-parameters-dialog')).toBeVisible()
  await page.getByRole('tab', { name: '后方通信车', exact: true }).click()
  const power = page.getByTestId('port-REAR_COMM_PLATFORM-microwave_link-txPower').locator('input')
  await power.fill('43')
  await power.press('Tab')
  await page.getByTestId('close-port-parameters').click()
  await expect(page.getByTestId('port-parameters-dialog')).toBeHidden()
  await expect(addedRow).toContainText('43')

  await page.getByRole('tab', { name: '节点配置' }).click()
  const platformTable = page.getByTestId('platform-table')
  const sourceRow = platformTable.getByRole('row').filter({ hasText: '后方指挥节点' })
  await sourceRow.getByRole('button', { name: '详情' }).click()
  await expect(page.getByTestId('platform-link-ids')).toContainText(/L-CFG-001/)
  await page.getByTestId('close-platform-details').click()
  const previousTargetRow = platformTable.getByRole('row').filter({ hasText: '高空前出中继节点' })
  await previousTargetRow.getByRole('button', { name: '详情' }).click()
  await expect(page.getByTestId('platform-link-ids')).not.toContainText(/L-CFG-001/)
  await page.getByTestId('close-platform-details').click()
  const targetRow = platformTable.getByRole('row').filter({ hasText: '空中无人作业节点 U02' })
  await targetRow.getByRole('button', { name: '详情' }).click()
  await expect(page.getByTestId('platform-link-ids')).toContainText(/L-CFG-001/)
  await page.getByTestId('close-platform-details').click()

  const savedResponse = page.waitForResponse((response) => response.request().method() === 'PUT'
    && new URL(response.url()).pathname === SCENARIO_PATH)
  await saveAndCancelPreview(page)
  const saved = await savedResponse
  expect(saved.status()).toBe(200)
  const savedDraft = ((await saved.json()) as ApiSuccess<ScenarioDraft>).data
  expect(savedDraft.config.links.at(-1)).toMatchObject({
    id: 'L-CFG-001',
    inheritPortParameters: true,
    sourcePlatformId: 'CMD-01',
    targetPlatformId: 'AIR-02',
    frequency: 915.125,
    bandwidth: 5.125,
    txPower: 43,
    dataRate: 80,
    rxFrequency: 8200,
  })
  expect(savedDraft.config.platforms.find((platform) => platform.id === 'CMD-01')?.linkIds).toContain('L-CFG-001')
  expect(savedDraft.config.informationDemand.find(item => item.linkId === 'L-CFG-001')).toMatchObject({
    sourcePlatformId: 'CMD-01', destinationPlatformIds: ['AIR-02'], direction: 'FORWARD', volumeMb: 3,
  })
  expect(savedDraft.config.platforms.find((platform) => platform.id === 'AIR-02')?.linkIds).toContain('L-CFG-001')
  expect(savedDraft.config.platforms.find((platform) => platform.id === 'UAV-01')?.linkIds).not.toContain('L-CFG-001')

  const reloadedResponse = page.waitForResponse((response) => response.request().method() === 'GET'
    && new URL(response.url()).pathname === SCENARIO_PATH)
  await page.reload()
  await page.getByTestId('scene-edit-SCN-001').click()
  const reloaded = await reloadedResponse
  expect(reloaded.status()).toBe(200)
  expect(((await reloaded.json()) as ApiSuccess<ScenarioDraft>).data).toEqual(savedDraft)
  await page.getByTestId('show-scenario-ids').click()
  await expect(page.getByRole('checkbox', { name: '显示编号', exact: true })).toBeChecked()
  await page.getByRole('tab', { name: '链路配置' }).click()
  const reloadedRow = page.getByTestId('link-table').getByRole('row').filter({ hasText: 'L-CFG-001' })
  await expect(reloadedRow).toContainText('AIR-02')
  await expect(reloadedRow).toContainText('915.125')
  await expect(reloadedRow).toContainText('5.125')
  await reloadedRow.getByRole('button', { name: '编辑' }).click()
  await expect(page.getByTestId('link-port-parameters')).toContainText('空中无人作业节点 U02（AIR-02） · microwave_link')
  await expect(page.getByTestId('link-power')).toHaveCount(0)
  await page.getByTestId('cancel-link').click()
  await page.getByRole('tab', { name: '节点配置' }).click()
  await platformTable.getByRole('row').filter({ hasText: '空中无人作业节点 U02' }).getByRole('button', { name: '详情' }).click()
  await expect(page.getByTestId('platform-link-ids')).toContainText(/L-CFG-001/)

  expectMockSaveErrors(audit, 1)
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('P2-4 OPERATOR persists jammer parameters, extensions, associations, and independent switches', async ({ page, request }) => {
  const audit = auditConsole(page)
  const baseline = await loadScenarioDraft(request)
  baseline.config.platforms.push({ ...structuredClone(baseline.config.platforms.find(platform => platform.id === 'STN-01')!),
    id: 'AJ-001', name: '机载干扰平台', type: 'AIRBORNE_JAMMER_PLATFORM', category: 'air', jammerIds: [], sensorIds: [] })
  expect((await request.put(`${MOCK_ORIGIN}${SCENARIO_PATH}`, { headers: { Origin: UI_ORIGIN, 'X-Demo-Role': 'OPERATOR' },
    data: { config: baseline.config, uiExtensions: baseline.uiExtensions, expectedRevision: baseline.revision } })).status()).toBe(200)

  await loginAs(page, 'operator')
  const loaded = page.waitForResponse((response) => response.request().method() === 'GET'
    && new URL(response.url()).pathname === SCENARIO_PATH)
  await page.getByRole('link', { name: '场景配置', exact: true }).click()
  await page.getByTestId('scene-edit-SCN-001').click()
  expect((await loaded).status()).toBe(200)
  await page.getByTestId('show-scenario-ids').click()
  await expect(page.getByRole('checkbox', { name: '显示编号', exact: true })).toBeChecked()
  await page.getByRole('tab', { name: '干扰设备' }).click()

  await expect(page.getByTestId('toggle-jammer-JAM-WB-01-TX')).toHaveClass(/is-checked/)
  await expect(page.getByTestId('toggle-jammer-JAM-SPOT-01-TX')).toHaveCount(0)
  await expect(page.getByTestId('toggle-jammer-JAM-WB-01-TX')).toHaveClass(/is-checked/)

  await page.getByTestId('add-jammer').click()
  await expect(page.getByTestId('jammer-platform')).not.toContainText('后方指挥节点')
  const frequency = page.getByTestId('jammer-frequency').locator('input')
  const bandwidth = page.getByTestId('jammer-bandwidth').locator('input')
  await frequency.fill('0')
  await page.getByTestId('apply-jammer').click()
  await expect(page.locator('.el-form-item').filter({ has: page.getByTestId('jammer-frequency') }).getByText('干扰频率必须大于 0 MHz。', { exact: true })).toBeVisible()
  await frequency.fill('0.0001')
  await bandwidth.fill('0')
  await page.getByTestId('apply-jammer').click()
  await expect(page.locator('.el-form-item').filter({ has: page.getByTestId('jammer-bandwidth') }).getByText('干扰带宽必须大于 0 MHz。', { exact: true })).toBeVisible()
  await bandwidth.fill('0.0002')
  await page.getByTestId('jammer-type').click()
  await page.getByRole('option', { name: '瞄准式', exact: true }).click()
  await page.getByTestId('jammer-platform').click()
  await expect(page.getByRole('option', { name: '后方指挥节点（CMD-01）', exact: true })).toHaveCount(0)
  await page.getByRole('option', { name: '机载干扰平台（AJ-001）', exact: true }).click()
  // 一个干扰节点只放一台设备；输入为 dBm，保存合同仍为 W。
  await page.getByTestId('jammer-power').locator('input').fill('5')
  await page.getByTestId('jammer-range').locator('input').fill('1')
  await page.getByTestId('jammer-jamming-range').locator('input').fill('1')
  await page.getByTestId('apply-jammer').click()

  const addedRow = page.getByTestId('jammer-table').getByRole('row').filter({ hasText: 'JAM-CFG-001' })
  await expect(addedRow).toContainText('瞄准式')
  await expect(page.getByTestId('jammer-dialog')).toBeHidden()
  await expect(page.getByTestId('jammer-duration')).toHaveCount(0)
  await expect(page.getByTestId('jammer-auto-detect')).toHaveCount(0)
  await page.getByTestId('toggle-jammer-JAM-CFG-001').click()
  await expect(page.getByTestId('toggle-jammer-JAM-CFG-001')).not.toHaveClass(/is-checked/)
  await expect(page.getByTestId('toggle-jammer-JAM-WB-01-TX')).toHaveClass(/is-checked/)
  await page.getByTestId('toggle-jammer-JAM-CFG-001').click()
  await addedRow.getByRole('button', { name: '编辑' }).click()
  // 干扰指向不参与仿真，编辑框已不再提供（2026-11-24）。
  await expect(page.getByTestId('jammer-direction')).toHaveCount(0)
  await page.getByTestId('jammer-platform').click()
  await page.getByRole('option', { name: '机载干扰平台（AJ-001）', exact: true }).click()
  await page.getByTestId('apply-jammer').click()

  await page.getByTestId('delete-jammer-0').click()
  const jammerDeleteConfirmation = page.getByRole('tooltip').filter({ hasText: '确认删除该干扰设备？' })
  await expect(jammerDeleteConfirmation).toBeVisible()
  await jammerDeleteConfirmation.getByRole('button', { name: '删除', exact: true }).click()
  await expect(jammerDeleteConfirmation).toBeHidden()
  await expect(page.getByTestId('jammer-table').getByRole('row').filter({ hasText: 'JAM-WB-01-TX' })).toHaveCount(0)

  await page.getByRole('tab', { name: '节点配置' }).click()
  const platformTable = page.getByTestId('platform-table')
  await platformTable.getByRole('row').filter({ hasText: '机载干扰平台' }).getByRole('button', { name: '详情' }).click()
  await expect(page.getByTestId('platform-jammer-ids')).toContainText(/JAM-CFG-001/)
  await page.getByTestId('close-platform-details').click()
  await platformTable.getByRole('row').filter({ hasText: '后方指挥节点' }).getByRole('button', { name: '详情' }).click()
  await expect(page.getByTestId('platform-jammer-ids')).not.toContainText(/JAM-CFG-001/)
  await page.getByTestId('close-platform-details').click()

  const savedResponse = page.waitForResponse((response) => response.request().method() === 'PUT'
    && new URL(response.url()).pathname === SCENARIO_PATH)
  await saveAndCancelPreview(page)
  const saved = await savedResponse
  expect(saved.status()).toBe(200)
  const savedDraft = ((await saved.json()) as ApiSuccess<ScenarioDraft>).data
  expect(savedDraft.config.jammers.find((jammer) => jammer.id === 'JAM-CFG-001')).toEqual({
    id: 'JAM-CFG-001',
    platformId: 'AJ-001',
    type: 'SPOT',
    defaultPower: 10 ** ((5 - 30) / 10),
    frequency: 0.0001,
    bandwidth: 0.0002,
    // 距离按 km 输入、合同存米；释放范围取新建默认值 35 海里。
    detectionRange: 1000,
    jammingRange: 1000,
    releaseRange: 64820,
    triggerTimeS: 300,
  })
  expect(savedDraft.config.jammers.some((jammer) => jammer.id === 'JAM-WB-01-TX')).toBe(false)
  expect(savedDraft.uiExtensions.jammers.find((extension) => extension.jammerId === 'JAM-CFG-001')).toEqual({
    jammerId: 'JAM-CFG-001',
    direction: 135,
    enabled: true,
  })
  expect(new Set(savedDraft.uiExtensions.jammers.map((extension) => extension.jammerId))).toEqual(
    new Set(savedDraft.config.jammers.map((jammer) => jammer.id)),
  )
  expect(savedDraft.config.jammers.every((jammer) => !('direction' in jammer) && !('duration' in jammer) && !('enabled' in jammer))).toBe(true)

  const reloadedResponse = page.waitForResponse((response) => response.request().method() === 'GET'
    && new URL(response.url()).pathname === SCENARIO_PATH)
  await page.reload()
  await page.getByTestId('scene-edit-SCN-001').click()
  expect((await reloadedResponse).status()).toBe(200)
  expect(await loadScenarioDraft(request)).toEqual(savedDraft)
  await page.getByTestId('show-scenario-ids').click()
  await expect(page.getByRole('checkbox', { name: '显示编号', exact: true })).toBeChecked()
  await page.getByRole('tab', { name: '干扰设备' }).click()
  const reloadedRow = page.getByTestId('jammer-table').getByRole('row').filter({ hasText: 'JAM-CFG-001' })
  await expect(reloadedRow).toContainText('AJ-001')
  await expect(page.getByTestId('jammer-table').getByRole('columnheader', { name: '干扰指向', exact: true })).toHaveCount(0)
  await expect(page.getByTestId('jammer-table').getByRole('columnheader', { name: '持续时间（s）', exact: true })).toHaveCount(0)
  await expect(page.getByTestId('toggle-jammer-JAM-CFG-001')).toHaveClass(/is-checked/)
  await reloadedRow.getByRole('button', { name: '编辑' }).click()
  await expect(page.getByTestId('jammer-direction')).toHaveCount(0)

  expectMockSaveErrors(audit, 1)
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('P2-5 OPERATOR validates warnings and locates an invalid time step', async ({ page, request }) => {
  const audit = auditConsole(page)
  const errorUrls: string[] = []
  page.on('console', message => { if (message.type() === 'error') errorUrls.push(message.location().url) })

  await loginAs(page, 'operator')
  const loaded = page.waitForResponse((response) => response.request().method() === 'GET'
    && new URL(response.url()).pathname === SCENARIO_PATH)
  await page.getByRole('link', { name: '场景配置', exact: true }).click()
  await page.getByTestId('scene-edit-SCN-001').click()
  expect((await loaded).status()).toBe(200)

  await page.getByTestId('scenario-rain-rate').locator('input').fill(String(RAIN_RATE_MAX + 1))
  const validate = page.getByTestId('save-scenario')
  const warningResponse = page.waitForResponse((response) => response.request().method() === 'POST'
    && new URL(response.url()).pathname === `${SCENARIO_PATH}/validate`)
  const confirmationRequired = page.waitForResponse(response => response.request().method() === 'POST'
    && response.url() === `${MOCK_ORIGIN}/api/v1/scripts/preview` && response.status() === 428)
  await validate.click()
  const warnings = await warningResponse
  expect(warnings.status()).toBe(200)
  expect((await warnings.json()).data.warnings).toContainEqual(expect.objectContaining({ code: 'RAIN_RATE_CAPPED', severity: 'WARNING' }))
  expect((await confirmationRequired).status()).toBe(428)
  const messageBox = page.locator('.el-message-box')
  await expect(messageBox).toContainText('场景存在校验警告，生成脚本前需要一次性确认。')
  await messageBox.getByRole('button', { name: '取消', exact: true }).click()
  await expect(messageBox).toBeHidden()
  const validationPanel = page.getByTestId('validation-panel')
  await expect(page.getByRole('alert').filter({ hasText: `降雨强度超过 ${RAIN_RATE_MAX} mm/h，链路计算按 ${RAIN_RATE_MAX} 封顶。` })).toBeVisible()

  await page.getByRole('tab', { name: '场景基础', exact: true }).click()
  const timeStep = page.getByTestId('scenario-time-step').locator('input')
  await timeStep.fill('-1')
  await validate.click()

  const timeStepIssue = validationPanel.getByRole('button').filter({ hasText: 'scenario.timeStep' })
  await expect(timeStepIssue).toContainText('时间步长必须大于 0 秒。')
  await timeStepIssue.click()
  await expect(timeStep).toBeFocused()

  expect(audit.errors).toEqual(['Failed to load resource: the server responded with a status of 428 (Precondition Required)'])
  expect(errorUrls).toEqual([`${MOCK_ORIGIN}/api/v1/scripts/preview`])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('P2-6 maintains templates in system management and applies them in scenario configuration', async ({ page, request }) => {
  const audit = auditConsole(page)
  const baseline = await loadScenarioDraft(request)

  await loginAs(page, 'admin')
  await page.getByRole('link', { name: '系统管理', exact: true }).click()
  const templatesLoaded = page.waitForResponse((response) => response.request().method() === 'GET'
    && new URL(response.url()).pathname === '/api/v1/templates')
  await page.getByRole('menuitem', { name: '场景模板维护', exact: true }).click()
  expect((await templatesLoaded).status()).toBe(200)
  await expect(page.getByLabel('场景模板维护', { exact: true })).toBeVisible()
  const library = page.getByTestId('template-library')
  await expect(library).not.toContainText('应用到当前场景')
  await expect(library).not.toContainText('场景模板维护')
  await expect(library).not.toContainText('请在场景配置中打开场景后新建或更新模板。')
  await expect(page.getByTestId('delete-template-TPL-SCN-001')).toBeDisabled()

  const messageBox = page.locator('.el-message-box')
  const sourceDialog = page.getByTestId('template-source-dialog')
  const submitTemplate = page.getByTestId('save-template-source')
  async function chooseSavedScene(): Promise<void> {
    await expect(sourceDialog).toBeVisible()
    await page.getByTestId('template-source-select').click()
    await page.getByRole('option').filter({ hasText: baseline.config.scenario.name }).click()
  }

  const createdName = 'E2E 管理员模板'
  await page.getByTestId('create-template').click()
  await expect(submitTemplate).toBeDisabled()
  await chooseSavedScene()
  await sourceDialog.locator('input[data-testid="template-source-name"], [data-testid="template-source-name"] input').fill(createdName)
  const createdResponse = page.waitForResponse((response) => response.request().method() === 'POST'
    && new URL(response.url()).pathname === '/api/v1/templates')
  await submitTemplate.click()
  expect((await createdResponse).status()).toBe(201)
  await expect(sourceDialog).toBeHidden()
  await expect(page.getByTestId('template-table')).toContainText(createdName)
  await expect(page.locator('.el-message--success').filter({ hasText: createdName })).toBeVisible()
  await expect(page.getByTestId('template-feedback')).toHaveCount(0)

  const { Buffer } = await import('node:' + 'buffer')
  const importedName = 'E2E 导入模板'
  const choosingTemplate = page.waitForEvent('filechooser')
  await page.getByTestId('import-template').click()
  const chooser = await choosingTemplate
  await chooser.setFiles({ name: '有语法错误的模板.json', mimeType: 'application/json', buffer: Buffer.from('{\n  "name": }') })
  await expect(page.getByTestId('template-feedback')).toContainText(/第 \d+ 行.*第 \d+ 列/)

  const importedResponse = page.waitForResponse((response) => response.request().method() === 'POST'
    && new URL(response.url()).pathname === '/api/v1/templates')
  await page.getByTestId('template-import-file').setInputFiles({
    name: '待导入模板.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ name: importedName, config: baseline.config })),
  })
  expect((await importedResponse).status()).toBe(201)
  await expect(page.getByTestId('template-table')).toContainText(importedName)

  const detailResponse = page.waitForResponse((response) => response.request().method() === 'GET'
    && new URL(response.url()).pathname === '/api/v1/templates/TPL-SCN-002')
  await page.getByTestId('load-template-TPL-SCN-002').click()
  expect((await detailResponse).status()).toBe(200)
  const details = page.getByTestId('template-detail')
  await expect(details).toContainText('TPL-SCN-002')
  await expect(details.getByRole('tab')).toHaveText(['概况', '节点', '链路', '设备'])
  await details.getByRole('tab', { name: '节点', exact: true }).click()
  await expect(details.getByRole('tabpanel', { name: '节点' })).toContainText(baseline.config.platforms[0]!.name)
  await page.getByTestId('close-template-detail').click()
  await expect(page.getByTestId('template-detail')).toBeHidden()
  await expect(page.getByTestId('template-feedback')).toHaveCount(0)

  await page.getByTestId('update-template-TPL-SCN-002').click()
  await expect(submitTemplate).toBeDisabled()
  await chooseSavedScene()
  const updatedResponse = page.waitForResponse((response) => response.request().method() === 'PUT'
    && new URL(response.url()).pathname === '/api/v1/templates/TPL-SCN-002')
  await submitTemplate.click()
  expect((await updatedResponse).status()).toBe(200)
  await expect(sourceDialog).toBeHidden()
  await expect(page.getByTestId('template-table').getByRole('row').filter({ hasText: createdName })).toContainText('2')

  const exportedResponse = page.waitForResponse((response) => response.request().method() === 'GET'
    && new URL(response.url()).pathname === '/api/v1/templates/TPL-SCN-002')
  await page.getByTestId('export-template-TPL-SCN-002').click()
  expect((await exportedResponse).status()).toBe(200)
  const exportPreview = page.getByTestId('template-export-preview')
  await expect(exportPreview).toContainText(`"name": "${createdName}"`)
  const downloading = page.waitForEvent('download')
  await page.getByTestId('download-template-json').click()
  const download = await downloading
  expect(download.suggestedFilename()).toBe('TPL-SCN-002-v2.json')
  expect(await download.failure()).toBeNull()
  await page.getByTestId('close-template-export').click()
  await expect(exportPreview).toBeHidden()

  const reimportedResponse = page.waitForResponse((response) => response.request().method() === 'POST'
    && new URL(response.url()).pathname === '/api/v1/templates')
  await page.getByTestId('template-import-file').setInputFiles(await download.path())
  expect((await reimportedResponse).status()).toBe(201)
  const templateTable = page.getByTestId('template-table')
  await expect(templateTable.getByText(createdName, { exact: true })).toBeVisible()
  await expect(templateTable.getByText(createdName + ' 副本', { exact: true })).toBeVisible()

  await page.getByTestId('delete-template-TPL-SCN-003').click()
  const deleteConfirmation = page.locator('.el-popconfirm').filter({ hasText: '确认删除该场景模板？' })
  await expect(deleteConfirmation).toBeVisible()
  const deletedResponse = page.waitForResponse((response) => response.request().method() === 'DELETE'
    && new URL(response.url()).pathname === '/api/v1/templates/TPL-SCN-003')
  await deleteConfirmation.getByRole('button', { name: '删除', exact: true }).click()
  expect((await deletedResponse).status()).toBe(200)
  await expect(page.getByTestId('template-table')).not.toContainText(importedName)
  await expect(page.getByTestId('latest-confirmation')).toContainText(/CONF-P2-\d{3}/)
  await expect(page.getByTestId('latest-confirmation')).toContainText('已完成')

  const adminHeaders = { Origin: UI_ORIGIN, 'X-Demo-Role': 'ADMIN' }
  const beforeReferencedDelete = await request.get(`${MOCK_ORIGIN}/api/v1/templates/TPL-SCN-001`, { headers: adminHeaders })
  expect(beforeReferencedDelete.status()).toBe(200)
  const beforeTemplate = ((await beforeReferencedDelete.json()) as ApiSuccess<ScenarioTemplate>).data
  const confirmationResponse = await request.post(`${MOCK_ORIGIN}/api/v1/confirmations`, {
    headers: adminHeaders,
    data: { action: 'OFFICIAL_TEMPLATE_DELETE', objectId: 'TPL-SCN-001' },
  })
  expect(confirmationResponse.status()).toBe(201)
  const confirmation = ((await confirmationResponse.json()) as ApiSuccess<ConfirmationContext>).data
  const confirmedResponse = await request.post(`${MOCK_ORIGIN}/api/v1/confirmations/${confirmation.confirmationId}`, {
    headers: adminHeaders,
    data: { confirm: true },
  })
  expect(confirmedResponse.status()).toBe(200)
  const referencedDelete = await request.delete(`${MOCK_ORIGIN}/api/v1/templates/TPL-SCN-001`, {
    headers: { ...adminHeaders, 'X-Confirmation-Id': confirmation.confirmationId },
  })
  expect(referencedDelete.status()).toBe(409)
  const afterReferencedDelete = await request.get(`${MOCK_ORIGIN}/api/v1/templates/TPL-SCN-001`, { headers: adminHeaders })
  expect(afterReferencedDelete.status()).toBe(200)
  expect(((await afterReferencedDelete.json()) as ApiSuccess<ScenarioTemplate>).data).toEqual(beforeTemplate)
  await expect(page.getByTestId('template-table')).toContainText('跨海通联演示官方基线')

  await page.getByTestId('logout').click()
  await page.waitForURL('**/login')
  await loginAs(page, 'operator')
  const operatorScenarioLoaded = page.waitForResponse((response) => response.request().method() === 'GET'
    && new URL(response.url()).pathname === SCENARIO_PATH)
  await page.getByRole('link', { name: '场景配置', exact: true }).click()
  await page.getByTestId('scene-edit-SCN-001').click()
  expect((await operatorScenarioLoaded).status()).toBe(200)
  const operatorTemplatesLoaded = page.waitForResponse((response) => response.request().method() === 'GET'
    && new URL(response.url()).pathname === '/api/v1/templates')
  await page.getByTestId('open-scenario-templates').click()
  expect((await operatorTemplatesLoaded).status()).toBe(200)

  await expect(page.getByTestId('create-template')).toHaveCount(0)
  await expect(page.getByTestId('import-template')).toHaveCount(0)
  await expect(page.getByTestId('update-template-TPL-SCN-001')).toHaveCount(0)
  await expect(page.getByTestId('export-template-TPL-SCN-001')).toHaveCount(0)
  await expect(page.getByTestId('delete-template-TPL-SCN-001')).toHaveCount(0)
  await expect(page.getByTestId('load-template-TPL-SCN-001')).toBeVisible()
  await expect(page.getByTestId('copy-template-TPL-SCN-001')).toBeVisible()
  await expect(page.getByTestId('load-template-TPL-SCN-001')).toHaveText('查看详情')
  await expect(page.getByTestId('copy-template-TPL-SCN-001')).toHaveText('应用到当前场景')

  const operatorDetailResponse = page.waitForResponse((response) => response.request().method() === 'GET'
    && new URL(response.url()).pathname === '/api/v1/templates/TPL-SCN-001')
  await page.getByTestId('load-template-TPL-SCN-001').click()
  expect((await operatorDetailResponse).status()).toBe(200)
  await page.getByTestId('copy-template-TPL-SCN-001').click()
  await messageBox.locator('input').fill('E2E 操作员场景')
  const operatorCopyResponse = page.waitForResponse((response) => response.request().method() === 'POST'
    && new URL(response.url()).pathname === '/api/v1/templates/TPL-SCN-001/copy')
  await messageBox.getByRole('button', { name: '应用', exact: true }).click()
  expect((await operatorCopyResponse).status()).toBe(201)
  await expect(page.locator('.el-message--success').filter({ hasText: 'E2E 操作员场景' })).toBeVisible()
  await expect(page.getByTestId('template-feedback')).toHaveCount(0)

  expect(audit.errors).toEqual([])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('P2-7 OPERATOR persists and reloads full data parameters without scenario operations', async ({ page, request }) => {
  const audit = auditConsole(page)
  const baseline = await loadScenarioDraft(request)

  await loginAs(page, 'operator')
  const loaded = page.waitForResponse((response) => response.request().method() === 'GET'
    && new URL(response.url()).pathname === SCENARIO_PATH)
  await page.getByRole('link', { name: '场景配置', exact: true }).click()
  await page.getByTestId('scene-edit-SCN-001').click()
  expect((await loaded).status()).toBe(200)
  // 传感器页已并入干扰设备（2026-11-24），不再提供传感器编辑入口；旧传感器数据随保存原样保留。
  await expect(page.getByRole('tab', { name: '传感器', exact: true })).toHaveCount(0)
  await expect(page.getByTestId('output-directory')).toHaveCount(0)
  await expect(page.getByTestId('output-events')).toHaveCount(0)
  await page.getByRole('tab', { name: '链路配置' }).click()
  await page.getByTestId('edit-link-0').click()
  await expect(page.getByTestId('link-dialog')).toBeVisible()
  await expect(page.getByTestId('information-demand-table')).toHaveCount(0)
  await expect(page.getByTestId('link-legacy-demand')).toHaveCount(0)
  await page.getByTestId('link-direction').click()
  await page.getByRole('option', { name: '前向', exact: true }).click()
  await page.getByTestId('demand-type').click()
  await page.getByRole('option', { name: '目标指令', exact: true }).click()
  await page.getByTestId('demand-volume-unit').click()
  await page.getByRole('option', { name: 'MB', exact: true }).click()
  await page.getByTestId('demand-volume').locator('input').fill('3')
  await page.getByTestId('demand-frequency').locator('input').fill('2')
  await expect(page.getByTestId('demand-id')).toHaveCount(0)
  await expect(page.getByTestId('demand-enabled')).toHaveCount(0)
  await expect(page.getByTestId('demand-priority')).toHaveCount(0)
  await page.getByTestId('demand-latency').locator('input').fill('250')
  await page.getByTestId('demand-rate').locator('input').fill('6')
  await page.getByTestId('apply-link').click()
  await expect(page.getByTestId('link-dialog')).toHaveCount(0)

  const savedResponse = page.waitForResponse((response) => response.request().method() === 'PUT'
    && new URL(response.url()).pathname === SCENARIO_PATH)
  await saveAndCancelPreview(page)
  expect((await savedResponse).status()).toBe(200)

  const reloadedResponse = page.waitForResponse((response) => response.request().method() === 'GET'
    && new URL(response.url()).pathname === SCENARIO_PATH)
  await page.reload()
  await page.getByTestId('scene-edit-SCN-001').click()
  expect((await reloadedResponse).status()).toBe(200)
  await expect(page.getByTestId('output-directory')).toHaveCount(0)
  await expect(page.getByTestId('output-write-interval')).toHaveCount(0)
  await page.getByRole('tab', { name: '链路配置' }).click()
  await page.getByTestId('edit-link-0').click()
  await expect(page.getByTestId('demand-type')).toContainText('目标指令')
  await expect(page.getByTestId('demand-volume').locator('input')).toHaveValue('3')
  await expect(page.getByTestId('demand-volume-unit')).toContainText('MB')
  await page.getByTestId('cancel-link').click()

  const persisted = await loadScenarioDraft(request)
  expect(persisted.config.sensors).toEqual(baseline.config.sensors)
  expect(persisted.uiExtensions.sensors).toEqual(baseline.uiExtensions.sensors)
  expect(persisted.config.output).toEqual(APP_CONFIG.scenarioOutput)
  expect(persisted.config.informationDemand.find(item => item.linkId === baseline.config.links[0]!.id)).toMatchObject({
    informationType: '目标指令', direction: 'FORWARD', volumeMb: 3, frequencyHz: 2, priority: 'NORMAL', maxLatencyMs: 250, minDataRateMbps: 6,
  })

  for (const id of ['open-scenario-operations', 'import-scenario-snapshot', 'undo-scenario', 'reset-scenario', 'scenario-json-preview']) {
    await expect(page.getByTestId(id)).toHaveCount(0)
  }

  expectMockSaveErrors(audit, 1)
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('OPERATOR checks fields on save without a separate script preview or preflight entry', async ({ page }) => {
  const audit = auditConsole(page)
  const errorUrls: string[] = []
  page.on('console', message => { if (message.type() === 'error') errorUrls.push(message.location().url) })
  await loginAs(page, 'operator')
  const loaded = page.waitForResponse((response) => response.request().method() === 'GET'
    && new URL(response.url()).pathname === SCENARIO_PATH)
  await page.getByRole('link', { name: '场景配置', exact: true }).click()
  await page.getByTestId('scene-edit-SCN-001').click()
  expect((await loaded).status()).toBe(200)

  await page.getByTestId('scenario-time-step').locator('input').fill('6')
  await page.getByTestId('scenario-name').fill('')
  await page.getByTestId('save-scenario').click()
  await expect(page.getByTestId('validation-panel')).toBeVisible()
  // 定位会切回基础配置并卸载校验面板，面板内容须在定位前断言。
  await expect(page.getByTestId('validation-panel')).toContainText('基本信息 · 场景名称')
  await expect(page.getByTestId('validation-panel')).not.toContainText('output.writeInterval')
  await page.getByTestId('validation-panel').locator('[data-field-path="scenario.name"]').click()
  await expect(page.getByRole('tab', { name: '场景基础', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('scenario-name')).toBeFocused()
  await expect(page.locator('[data-field-path="scenario.name"]')).toContainText('场景名称为必填项，且不能超过 128 个字符。')
  await expect(page.getByTestId('workflow-script')).toHaveCount(0)
  await expect(page.getByTestId('script-preview-panel')).toHaveCount(0)

  const restored = page.waitForResponse((response) => response.request().method() === 'GET'
    && new URL(response.url()).pathname === SCENARIO_PATH)
  await page.reload()
  await page.getByTestId('scene-edit-SCN-001').click()
  expect((await restored).status()).toBe(200)
  await expect(page.getByRole('tab')).toHaveCount(6)
  await expect(page.getByRole('tab', { name: '通信设备参数', exact: true })).toBeVisible()
  await expect(page.locator('.scenario-workflow-hint')).toHaveCount(0)
  await expect(page.locator('.scenario-workflow-bar')).toContainText('已就绪')
  await expect(page.getByTestId('next-script')).toHaveCount(0)
  await expect(page.getByTestId('workflow-script')).toHaveCount(0)
  await expect(page.getByTestId('workflow-validation')).toHaveCount(0)
  await expect(page.getByTestId('save-scenario')).toBeEnabled()
  await page.getByTestId('scenario-rain-rate').locator('input').fill(String(RAIN_RATE_MAX + 1))
  const validationFinished = page.waitForResponse((response) => response.request().method() === 'POST'
    && new URL(response.url()).pathname === `${SCENARIO_PATH}/validate`)
  const automaticConfirmationRequired = page.waitForResponse(response => response.request().method() === 'POST'
    && response.url() === `${MOCK_ORIGIN}/api/v1/scripts/preview` && response.status() === 428)
  await page.getByTestId('save-scenario').click()
  expect((await validationFinished).status()).toBe(200)
  expect((await automaticConfirmationRequired).status()).toBe(428)
  const messageBox = page.locator('.el-message-box')
  await expect(messageBox).toContainText('场景存在校验警告，生成脚本前需要一次性确认。')
  await messageBox.getByRole('button', { name: '取消', exact: true }).click()
  await expect(messageBox).toBeHidden()
  await expect(page.getByTestId('workflow-script')).toHaveCount(0)
  await expect(page.getByTestId('preflight-script')).toHaveCount(0)
  await expect(page.getByTestId('script-preview-panel')).toHaveCount(0)
  await page.getByRole('tab', { name: '场景基础', exact: true }).click()
  await page.getByTestId('scenario-name').fill('流程回归：修改后重新生成')
  await expect(page.locator('.scenario-workflow-bar')).toContainText('未保存')
  await expect(page.getByTestId('workflow-script')).toHaveCount(0)
  await expect(page.getByTestId('script-preview')).toHaveCount(0)
  await expect(page.getByTestId('workflow-validation')).toHaveCount(0)

  expect(audit.errors).toEqual([
    'Failed to load resource: the server responded with a status of 428 (Precondition Required)',
  ])
  expect(errorUrls).toEqual([`${MOCK_ORIGIN}/api/v1/scripts/preview`])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})

test('P3-1/P3-2 OPERATOR controls a run and reads one realtime telemetry frame', async ({ page, request }) => {
  const audit = auditConsole(page)
  const runLoaded = page.waitForResponse((response) => response.request().method() === 'GET'
    && new URL(response.url()).pathname === '/api/v1/simulations')
  // 02f01ff 起每次新建运行按序编号（RUN-002…），命令路径不再固定为 RUN-001。
  const waitForCommand = (command: string) => page.waitForResponse((response) => response.request().method() === 'POST'
    && SIMULATION_COMMAND_PATH.test(new URL(response.url()).pathname)
    && response.request().postDataJSON().command === command)

  await loginAs(page, 'operator')
  expect((await runLoaded).status()).toBe(200)
  const toolbar = page.getByLabel('仿真控制', { exact: true })
  await expect(toolbar.locator('.simulation-toolbar__runtime')).toHaveCount(0)
  await expect(toolbar.getByTestId('simulation-start')).toBeEnabled()
  const footer = page.locator('.situation-footer')
  await expect(footer).toContainText('实时已订阅')
  await expect(footer).not.toContainText('固定帧')
  await expect(footer).not.toContainText('数据时刻')
  await expect(footer).toHaveAttribute('data-frame-id', 'F-00042')
  const telemetryPanel = page.getByLabel('链路、干扰与事件', { exact: true })
  await expect(telemetryPanel).toContainText('DET-042 · F-00042')
  await expect(telemetryPanel).toContainText('SW-003 · F-00042')
  const degradedLink = telemetryPanel.locator('tr[data-link-id="L-DL-03"]')
  await expect(telemetryPanel.getByRole('columnheader', { name: 'SNR', exact: true })).toHaveCount(0)
  await expect(telemetryPanel.getByRole('columnheader', { name: '误码率', exact: true })).toHaveCount(0)
  await expect(degradedLink).not.toContainText('7.10')
  await expect(degradedLink).not.toContainText('2.4e-4')
  await expect(page.getByLabel('当前帧指标').locator('select')).toHaveCount(0)
  await expect(telemetryPanel.locator('tr[data-link-id]')).toHaveCount(10)
  await expect(page.getByLabel('当前帧指标').locator('.metric-panel__item span')).toHaveText([
    '在线业务信息节点', '正常链路', '劣化链路', '中断链路',
  ])
  await expect(page.getByLabel('当前帧指标')).toContainText('劣化链路1')
  await degradedLink.click()
  const linkDialog = page.locator('.link-quality-dialog')
  await expect(linkDialog.locator('[data-frame-id="F-00042"]')).toBeVisible()
  await expect(linkDialog).toContainText('信噪比 SNR7.10 dB')
  await expect(linkDialog).toContainText('误码率2.4e-4')
  await linkDialog.locator('.el-dialog__headerbtn').click()
  await expect(linkDialog).not.toBeVisible()

  const remotePage = await page.context().newPage()
  const remoteAudit = auditConsole(remotePage)
  const remoteRunLoaded = remotePage.waitForResponse((response) => response.request().method() === 'GET'
    && new URL(response.url()).pathname === '/api/v1/simulations')
  const waitForRemoteCommand = (command: string) => remotePage.waitForResponse((response) => response.request().method() === 'POST'
    && SIMULATION_COMMAND_PATH.test(new URL(response.url()).pathname)
    && response.request().postDataJSON().command === command)
  await loginAs(remotePage, 'operator')
  expect((await remoteRunLoaded).status()).toBe(200)
  const remoteToolbar = remotePage.getByLabel('仿真控制', { exact: true })
  const remoteCreated = remotePage.waitForResponse((response) => response.request().method() === 'POST'
    && new URL(response.url()).pathname === '/api/v1/simulations')
  const remoteStarted = waitForRemoteCommand('START')
  await remoteToolbar.getByTestId('simulation-start').click()
  expect((await remoteCreated).status()).toBe(201)
  expect((await remoteStarted).status()).toBe(200)
  await expect(toolbar.getByTestId('simulation-pause')).toBeEnabled()
  await expect(toolbar.getByTestId('simulation-start')).toBeDisabled()
  expect((await loadScenarioDraft(request)).locked).toBe(true)

  const remoteStopped = waitForRemoteCommand('STOP')
  await remoteToolbar.getByTestId('simulation-stop').click()
  await expect(remotePage.getByTestId('confirm-stop')).toHaveCount(0)
  expect((await remoteStopped).status()).toBe(200)
  await expect(toolbar.getByTestId('simulation-start')).toBeEnabled()
  await expect(toolbar.getByTestId('simulation-stop')).toBeDisabled()
  expect((await loadScenarioDraft(request)).locked).toBe(false)
  expect(remoteAudit.errors).toEqual([])
  expect(remoteAudit.http404s).toEqual([])
  expect([...remoteAudit.nonLoopbackHosts]).toEqual([])
  await remotePage.close()

  const created = page.waitForResponse((response) => response.request().method() === 'POST'
    && new URL(response.url()).pathname === '/api/v1/simulations')
  const started = waitForCommand('START')
  await toolbar.getByTestId('simulation-start').click()
  expect((await created).status()).toBe(201)
  expect((await started).status()).toBe(200)
  await expect(toolbar.getByTestId('simulation-pause')).toBeEnabled()
  expect((await (await started).json()).data).toMatchObject({ uiStatus: 'RUNNING', configLocked: true, canonical: { processId: 2900 } })
  expect((await loadScenarioDraft(request)).locked).toBe(true)

  const paused = waitForCommand('PAUSE')
  await toolbar.getByTestId('simulation-pause').click()
  expect((await paused).status()).toBe(200)
  await expect(toolbar.getByTestId('simulation-start')).toContainText('继续')
  await expect(toolbar.getByTestId('simulation-step')).toHaveCount(0)
  await expect(toolbar.getByRole('combobox', { name: '运行模式' })).toHaveCount(0)

  const confirmationCreated = page.waitForResponse((response) => response.request().method() === 'POST'
    && new URL(response.url()).pathname === '/api/v1/confirmations')
  const confirmationAccepted = page.waitForResponse((response) => response.request().method() === 'POST'
    && /^\/api\/v1\/confirmations\/[^/]+$/.test(new URL(response.url()).pathname))
  const stopped = waitForCommand('STOP')
  await toolbar.getByTestId('simulation-stop').click()
  expect((await confirmationCreated).status()).toBe(201)
  expect((await confirmationAccepted).status()).toBe(200)
  expect((await stopped).status()).toBe(200)
  await expect(page.getByTestId('confirm-stop')).toHaveCount(0)
  await expect(toolbar.getByTestId('simulation-start')).toBeEnabled()
  await expect(toolbar.locator('.simulation-toolbar__runtime')).toHaveCount(0)
  expect((await (await stopped).json()).data).toMatchObject({ uiStatus: 'STOPPED', configLocked: false, canonical: { currentTime: 0, processId: null } })
  expect((await loadScenarioDraft(request)).locked).toBe(false)

  const scenarioLoaded = page.waitForResponse((response) => response.request().method() === 'GET'
    && new URL(response.url()).pathname === SCENARIO_PATH)
  await page.getByRole('link', { name: '场景配置', exact: true }).click()
  await page.getByTestId('scene-edit-SCN-001').click()
  expect((await scenarioLoaded).status()).toBe(200)
  await expect(page.getByTestId('scenario-name')).toBeEnabled()

  expect(audit.errors).toEqual([])
  expect(audit.http404s).toEqual([])
  expect([...audit.nonLoopbackHosts]).toEqual([])
})
