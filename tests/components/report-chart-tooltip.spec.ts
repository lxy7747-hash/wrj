import { describe, expect, it } from 'vitest'
import { buildLineChartPoints, formatBarChartTooltip, formatChartMinutesSeconds, formatChartValue, formatLineChartTooltip, formatRadarChartTooltip } from '../../src/features/reports/chart-tooltip'

describe('评估报表折线图悬浮提示与断点处理', () => {
  it('将横轴秒数格式化为 XX分xx秒（支持小数秒）', () => {
    expect(formatChartMinutesSeconds(0)).toBe('00分00秒')
    expect(formatChartMinutesSeconds(9)).toBe('00分09秒')
    expect(formatChartMinutesSeconds(65)).toBe('01分05秒')
    expect(formatChartMinutesSeconds(1324)).toBe('22分04秒')
    expect(formatChartMinutesSeconds(65.5)).toBe('01分05.5秒')
  })

  it('断点 null 占位插入在相邻采样中点，避免与真实数据点重合', () => {
    const points = buildLineChartPoints([
      { time: 10, value: 0 },
      { time: 20, value: 5 },
      { time: 50, value: 5, breakBefore: true },
    ])
    expect(points).toEqual([
      [10, 0],
      [20, 5],
      [35, null],
      { value: [50, 5], symbol: 'circle', symbolSize: 6 },
    ])
  })

  it('悬浮提示按 XX分xx秒显示时间并过滤 null 占位，不出现 null 秒', () => {
    const mixed = formatLineChartTooltip([
      { axisValue: 1324, value: [1324, null], marker: '<span>•</span>', seriesName: 'series0' },
      { axisValue: 1324, value: [1324, 18], marker: '<span>•</span>', seriesName: 'series0' },
    ], '秒')
    expect(mixed).toContain('22分04秒')
    expect(mixed).toContain('18 秒')
    expect(mixed).not.toContain('null')

    // 悬停在纯断档空隙（仅 null 占位）时返回空字符串隐藏提示框
    const gapOnly = formatLineChartTooltip([
      { axisValue: 35, value: [35, null], marker: '<span>•</span>', seriesName: 'series0' },
    ], '秒')
    expect(gapOnly).toBe('')

    // 过滤 ECharts 5 默认内部虚拟序列名 "series\u00000" 以及与单曲线标题重复的序列名
    const dummyNul = formatLineChartTooltip([
      { axisValue: 60, value: [60, 12], marker: '<span>•</span>', seriesName: 'series\u00000' },
    ], '秒')
    expect(dummyNul).toContain('01分00秒')
    expect(dummyNul).toContain('12 秒')
    expect(dummyNul).not.toContain('series')

    const singleNamed = formatLineChartTooltip([
      { axisValue: 60, value: [60, 12], marker: '<span>•</span>', seriesName: '连通时长随时间变化' },
    ], '秒', '连通时长随时间变化')
    expect(singleNamed).toContain('仿真时刻 01分00秒')
    expect(singleNamed).toContain('连通时长：')
    expect(singleNamed).toContain('12 秒')
    expect(singleNamed).not.toContain('连通时长随时间变化')
  })

  it('柱状图悬浮提示只显示类目与格式化数值，不显示 series0', () => {
    const html = formatBarChartTooltip([
      { axisValueLabel: '平均连通时长', dataIndex: 0, value: 1313.375, marker: '<span>•</span>', seriesName: 'series\u00000' },
    ], '秒', ['21分53.375秒'])
    expect(html).toContain('平均连通时长')
    expect(html).toContain('21分53.375秒')
    expect(html).not.toContain('series')

    const rawFloat = formatBarChartTooltip([
      { axisValueLabel: '平均干信比', dataIndex: 0, value: 32.880043098624895, marker: '<span>•</span>' },
    ], 'dB')
    expect(rawFloat).toContain('32.88 dB')
    expect(rawFloat).not.toContain('32.880043')
  })

  it('折线图与雷达图悬浮提示精简小数位数，不输出冗长浮点尾数', () => {
    expect(formatChartValue(25.515864315005558, 'dB')).toBe('25.52')
    expect(formatChartValue(0.3327479055043844, '比率')).toBe('0.3327')
    expect(formatChartValue(0.0002530402323227, '比率')).toBe('2.53e-4')
    expect(formatChartValue(1313.37538461538, '秒')).toBe('1313.38')

    const line = formatLineChartTooltip([
      { axisValue: 674, value: [674, 25.515864315005558], marker: '<span>•</span>', seriesName: '干信比随时间变化' },
    ], 'dB', '干信比随时间变化')
    expect(line).toContain('25.52 dB')
    expect(line).not.toContain('25.515864')

    const radar = formatRadarChartTooltip([
      { label: '平均连通时长', value: 99.952435, displayValue: '21分53.375秒' },
      { label: '平均干信比', value: 79.05895029, displayValue: '25.52 dB' },
      { label: '平均误码率', value: 0, displayValue: '2.53e-4' },
    ])
    expect(radar).toContain('平均连通时长：原值 21分53.375秒（评分 99.95 分）')
    expect(radar).toContain('平均干信比：原值 25.52 dB（评分 79.06 分）')
    expect(radar).not.toContain('79.05895')
  })
})
