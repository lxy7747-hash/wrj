import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import ElementPlus, { ElMessage, ElMessageBox } from 'element-plus'
import MissionResults from '../../src/components/situation/MissionResults.vue'
import { APP_CONFIG } from '../../src/config/app.config'
import { useAuthStore } from '../../src/stores/auth'

const jsonResponse = (data: unknown, status = 200) =>
  new Response(JSON.stringify({ data }), { status, headers: { 'Content-Type': 'application/json' } })

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('MissionResults 运行结果清理界面', () => {
  it.each(['report', 'replay'] as const)('%s 清理当前结果后切换记录，清空后留在运行结果空态', async view => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const auth = useAuthStore()
    auth.runtimeMode = 'LOCAL'

    let currentList = [
      {
        resultId: 'RESULT-11111111-1111-4111-8111-111111111111',
        scenarioId: 'SCN-1',
        scenarioName: '场景一',
        revision: 1,
        startedAt: '2026-11-30T01:00:00Z',
        completedAt: '2026-11-30T01:05:00Z',
      },
      {
        resultId: 'RESULT-22222222-2222-4222-8222-222222222222',
        scenarioId: 'SCN-2',
        scenarioName: '场景二',
        revision: 2,
        startedAt: '2026-11-30T02:00:00Z',
        completedAt: '2026-11-30T02:05:00Z',
      },
    ]

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (method === 'GET' && url.endsWith('/api/v1/mission-results')) {
        return jsonResponse(currentList)
      }
      if (method === 'DELETE' && url.includes('/api/v1/mission-results/')) {
        const id = decodeURIComponent(url.split('/').pop()!)
        currentList = currentList.filter(item => item.resultId !== id)
        return jsonResponse({ deletedIds: [id], deletedCount: 1 })
      }
      if (method === 'POST' && url.endsWith('/api/v1/mission-results/cleanup')) {
        const deletedIds = currentList.map(item => item.resultId)
        currentList = []
        return jsonResponse({ deletedIds, deletedCount: deletedIds.length, skippedActiveIds: [] })
      }
      return jsonResponse({}, 404)
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as never)
    const successToast = vi.spyOn(ElMessage, 'success').mockImplementation(() => undefined as never)

    const path = view === 'replay' ? '/replays' : '/reports'
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path, component: { template: '<div />' } }],
    })
    await router.push(path + '?resultId=RESULT-11111111-1111-4111-8111-111111111111')

    const wrapper = mount(MissionResults, {
      attachTo: document.body,
      props: { view },
      global: { plugins: [pinia, router, ElementPlus] },
    })

    try {
      await flushPromises()
      expect(wrapper.text().includes('查看报告／下载')).toBe(view === 'replay' && APP_CONFIG.showReports)
      const cleanupBtn = wrapper.get('[data-testid="mission-results-cleanup"]')
      await cleanupBtn.trigger('click')
      await flushPromises()

      // 删除当前选中的第一条结果，应自动切到剩余的第二条结果
      const deleteFirst = document.querySelector<HTMLButtonElement>('[data-testid="mission-result-delete-RESULT-11111111-1111-4111-8111-111111111111"]')!
      expect(deleteFirst).toBeTruthy()
      deleteFirst.click()
      await flushPromises()

      expect(router.currentRoute.value.query.resultId).toBe('RESULT-22222222-2222-4222-8222-222222222222')
      expect(successToast).toHaveBeenCalledWith('已清理 1 条运行结果')
      expect(wrapper.emitted('refresh')?.length).toBeGreaterThanOrEqual(1)

      // 清空全部剩余结果，应清除 query.resultId 并关闭弹窗
      const clearAll = document.querySelector<HTMLButtonElement>('[data-testid="mission-results-clear-all"]')!
      clearAll.click()
      await flushPromises()

      expect(router.currentRoute.value.fullPath).toBe(path)
      expect(successToast).toHaveBeenLastCalledWith('已清理 1 条运行结果')
      expect(wrapper.text()).toContain('暂无已完成的运行结果')
    } finally {
      wrapper.unmount()
    }
  })
})
