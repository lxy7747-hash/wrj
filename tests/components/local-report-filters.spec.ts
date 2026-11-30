import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import ElementPlus, { ElInputNumber, ElSelect, ElSelectV2 } from 'element-plus'
import { afterEach, describe, expect, it } from 'vitest'
import LocalReportTabs from '../../src/components/reports/LocalReportTabs.vue'
import { LOCAL_REPORT } from '../fixtures/local-report'

const wrappers: VueWrapper[] = []
function setup() {
  const evidence = structuredClone(LOCAL_REPORT.localEvidence)
  evidence.nodes.push({ platformId: 'C', name: '中继丙', type: 'AIR', side: 'blue', positionCount: 0, firstTimeS: 0, lastTimeS: 0 })
  evidence.connections.push({ eventId: 'LOG-L3', time: 8, scope: 'INTER_PLATFORM', sourcePlatformId: 'B', sourceDeviceId: 'tx2', targetPlatformId: 'C', targetDeviceId: 'rx2' })
  evidence.deviceEvents.push({ eventId: 'LOG-L4', type: 'COMM_TURNED_ON', time: 8, platformId: 'C', deviceId: 'rx2' })
  evidence.eventCount = 4
  const wrapper = mount(LocalReportTabs, { props: { evidence }, global: { plugins: [ElementPlus] } })
  wrappers.push(wrapper)
  return { wrapper: wrapper as VueWrapper, evidence }
}
async function openTimeline(wrapper: VueWrapper) {
  await wrapper.findAll('[role="tab"]').find(row => row.text() === '事件时间线')!.trigger('click')
  await flushPromises()
}
async function select(wrapper: VueWrapper, index: number, value: string) {
  const control = index === 0 ? wrapper.findComponent(ElSelect) : wrapper.findComponent(ElSelectV2)
  control.vm.$emit('update:modelValue', value)
  await flushPromises()
}
afterEach(() => { wrappers.splice(0).forEach(wrapper => wrapper.unmount()) })

describe('本地报告事件时间线筛选', () => {
  it('精确筛选保留关联节点的名称和实际事件详情，原始代码只在详情中出现', async () => {
    const { wrapper, evidence } = setup()
    await wrapper.setProps({
      sourceNodes: evidence.nodes,
      evidence: { ...evidence, nodes: evidence.nodes.slice(0, 1) },
      preciseFilter: true,
      timeline: [
        { id: 'LOG-L1', time: 2, type: 'LINK_ADDED_TO_MANAGER', subject: 'A', target: 'B', device: 'tx', stage: 'S1' },
        { id: 'LOG-L2', time: 3, type: 'PLATFORM_INACTIVE', subject: 'B' },
        { id: 'LOG-J1', time: 4, type: 'JAMMING_REQUEST_INITIATED', subject: 'B', device: 'jammer-01' },
      ],
    })
    await openTimeline(wrapper)
    const timeline = wrapper.get('[data-testid="report-event-timeline"]')
    const titles = timeline.findAll('strong').map(title => title.text())
    expect(titles[0]).toContain('通信关联登记 · 无人机甲 → 通信车乙')
    expect(titles[1]).toContain('其他运行事件 · 通信车乙')
    expect(titles[2]).toContain('干扰请求发起')
    expect(titles.join(' ')).not.toMatch(/PLATFORM_INACTIVE|JAMMING_REQUEST_INITIATED/)
    const details = timeline.findAll('details')
    for (const detail of details) {
      detail.element.setAttribute('open', '')
      await detail.trigger('toggle')
    }
    expect(details[0]!.text()).toContain('LOG-L1')
    expect(details[0]!.text()).toContain('tx')
    expect(details[0]!.text()).toContain('S1')
    expect(details[1]!.text()).toContain('PLATFORM_INACTIVE')
    expect(details[2]!.text()).toContain('jammer-01')
    expect(details[2]!.text()).not.toContain('通信端口')
    expect(timeline.text()).not.toContain('RUNTIME:')
  })

  it('汇总不显示明细筛选；时间线按节点、关联和时间筛选，空结果可见并可重置', async () => {
    const { wrapper, evidence } = setup()
    const original = structuredClone(evidence)
    expect(wrapper.find('[data-testid="report-details"]').exists()).toBe(false)
    expect(wrapper.find('[aria-label="报告明细筛选"]').exists()).toBe(false)
    await openTimeline(wrapper)
    expect(wrapper.find('[aria-label="报告明细筛选"]').exists()).toBe(true)
    await select(wrapper, 0, 'C')
    await select(wrapper, 1, 'LOG-L3')
    const inputs = wrapper.findAllComponents(ElInputNumber)
    inputs[0]!.vm.$emit('update:modelValue', 8)
    inputs[1]!.vm.$emit('update:modelValue', 8)
    await flushPromises()
    expect(wrapper.findAll('.el-timeline-item')).toHaveLength(2)
    inputs[0]!.vm.$emit('update:modelValue', 9)
    inputs[1]!.vm.$emit('update:modelValue', 10)
    await flushPromises()
    expect(wrapper.get('.el-empty').text()).toContain('暂无符合条件的数据')
    expect(wrapper.findAll('.el-timeline-item')).toHaveLength(0)
    await wrapper.findAll('button').find(row => row.text() === '重置筛选')!.trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.el-timeline-item').length).toBeGreaterThan(0)
    expect(evidence).toEqual(original)
  })

  it('无效时间范围只在事件时间线提示，切换报告清空条件且不改写原始数据', async () => {
    const { wrapper, evidence } = setup()
    const original = structuredClone(evidence)
    await openTimeline(wrapper)
    await select(wrapper, 0, 'A')
    const inputs = wrapper.findAllComponents(ElInputNumber)
    inputs[0]!.vm.$emit('update:modelValue', 9)
    inputs[1]!.vm.$emit('update:modelValue', 1)
    await flushPromises()
    expect(wrapper.find('.el-alert--error').text()).toContain('开始时刻不得晚于结束时刻')
    expect(wrapper.findAll('.el-timeline-item')).toHaveLength(0)
    await wrapper.findAll('[role="tab"]').find(row => row.text() === '汇总')!.trigger('click')
    await flushPromises()
    expect(wrapper.find('.el-alert--error').exists()).toBe(false)
    expect(wrapper.find('[aria-label="报告明细筛选"]').exists()).toBe(false)
    expect(evidence).toEqual(original)
    await wrapper.setProps({ evidence: structuredClone(original) })
    await openTimeline(wrapper)
    expect(wrapper.findAllComponents(ElInputNumber).every(input => input.props('modelValue') === null)).toBe(true)
    expect(wrapper.findAll('.el-timeline-item').length).toBeGreaterThan(0)
  })
})
