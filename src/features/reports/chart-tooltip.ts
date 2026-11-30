export interface LineChartRowInput {
  value: number
  time?: number
  breakBefore?: boolean
}

export type LineChartPoint =
  | [number, number | null]
  | { value: [number, number]; symbol: 'circle'; symbolSize: number }

export interface EChartsTooltipItem {
  axisValue?: unknown
  axisValueLabel?: string
  name?: string
  dataIndex?: number
  value?: unknown
  data?: unknown
  marker?: string
  seriesName?: string
}

function isEChartsDummySeriesName(name: string | undefined): boolean {
  if (!name) return true
  return /^\0*series\0*\d+$/u.test(name.trim())
}

/** 格式化图表数值：避免在悬浮提示中输出过长原始浮点小数。 */
export function formatChartValue(value: number, unit = ''): string {
  if (!Number.isFinite(value)) return '暂无数据'
  if (Object.is(value, -0) || value === 0) return '0'
  if (unit === '比率') {
    if (Math.abs(value) < 1e-3) return value.toExponential(2)
    return String(Number(value.toFixed(4)))
  }
  if (unit === '次' && Math.abs(value - Math.round(value)) < 1e-9) {
    return String(Math.round(value))
  }
  return String(Number(value.toFixed(2)))
}

/** 将秒数格式化为「XX分xx秒」（两位补零，小数秒保留最多 3 位），供折线图悬浮提示展示。 */
export function formatChartMinutesSeconds(seconds: number): string {
  if (!Number.isFinite(seconds)) return '暂无数据'
  const sign = seconds < 0 ? '-' : ''
  const rounded = Math.round(Math.abs(seconds) * 1000) / 1000
  const minutes = Math.floor(rounded / 60)
  const remainder = Number((rounded % 60).toFixed(3))
  const wholeSeconds = Math.floor(remainder)
  const frac = Number((remainder - wholeSeconds).toFixed(3))
  const minText = String(minutes).padStart(2, '0')
  const secText = frac > 0
    ? `${String(wholeSeconds).padStart(2, '0')}${String(frac).slice(1)}`
    : String(wholeSeconds).padStart(2, '0')
  return `${sign}${minText}分${secText}秒`
}

/** 生成 ECharts 折线点序列：断点占位放在相邻两点的中点，避免与有效采样点共用横坐标。 */
export function buildLineChartPoints(data: readonly LineChartRowInput[]): LineChartPoint[] {
  const points: LineChartPoint[] = []
  data.forEach((row, index) => {
    const time = row.time ?? index
    if (index > 0 && row.breakBefore) {
      const prevTime = data[index - 1]!.time ?? (index - 1)
      const gapTime = time > prevTime ? (prevTime + time) / 2 : time
      points.push([gapTime, null])
    }
    const isolated = (index === 0 || row.breakBefore) && (index === data.length - 1 || data[index + 1]?.breakBefore)
    points.push(isolated ? { value: [time, row.value], symbol: 'circle', symbolSize: 6 } : [time, row.value])
  })
  return points
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

type RadarMetric = { label: string; value: number; displayValue?: string }

export function formatRadarMetricValue(row: RadarMetric): string {
  const score = `${Number(row.value.toFixed(2))} 分`
  return row.displayValue === undefined ? `评分 ${score}` : `原值 ${row.displayValue}（评分 ${score}）`
}

export function formatRadarChartTooltip(rows: readonly RadarMetric[]): string {
  return rows.map(row => `<div>${escapeHtml(row.label)}：${escapeHtml(formatRadarMetricValue(row))}</div>`).join('')
}

function extractPointCoords(item: EChartsTooltipItem): { x: number; y: number } | null {
  const raw = Array.isArray(item.value)
    ? item.value
    : (item.data && typeof item.data === 'object' && Array.isArray((item.data as { value?: unknown }).value)
      ? (item.data as { value: unknown[] }).value
      : null)
  const x = raw ? Number(raw[0]) : Number(item.axisValue)
  const y = raw ? raw[1] : item.value
  if (!Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) return null
  return { x, y }
}

/** 格式化折线图悬浮提示：横轴时刻按「XX分xx秒」展示，过滤掉断点产生的 null 占位和 ECharts 默认 series\0N 名称。 */
export function formatLineChartTooltip(params: unknown, unit: string, chartTitle?: string): string {
  const items: EChartsTooltipItem[] = Array.isArray(params)
    ? params
    : (params && typeof params === 'object' ? [params as EChartsTooltipItem] : [])
  const valid = items
    .map(item => {
      const coords = extractPointCoords(item)
      return coords ? { item, ...coords } : null
    })
    .filter((entry): entry is { item: EChartsTooltipItem; x: number; y: number } => entry !== null)
  if (!valid.length) return ''
  const header = `仿真时刻 ${formatChartMinutesSeconds(valid[0]!.x)}`
  const metricName = valid.length === 1 ? chartTitle?.match(/^(.+)随时间变化$/u)?.[1] : undefined
  const unitSuffix = unit ? ` ${escapeHtml(unit)}` : ''
  const lines = valid.map(({ item, y }) => {
    const marker = typeof item.marker === 'string' ? item.marker : ''
    const showName = !isEChartsDummySeriesName(item.seriesName) && !(valid.length === 1 && chartTitle && item.seriesName === chartTitle)
    const name = showName ? item.seriesName : metricName
    const label = name ? `${escapeHtml(name)}：` : ''
    return `<div>${marker}${label}<strong>${escapeHtml(formatChartValue(y, unit))}${unitSuffix}</strong></div>`
  })
  return `<div style="font-variant-numeric:tabular-nums"><div style="margin-bottom:4px">${escapeHtml(header)}</div>${lines.join('')}</div>`
}

/** 格式化柱状图悬浮提示：只展示类目与格式化数值，绝不暴露 ECharts 默认 series\0N 名称。 */
export function formatBarChartTooltip(params: unknown, unit: string, displayValues: readonly (string | undefined)[] = []): string {
  const items: EChartsTooltipItem[] = Array.isArray(params)
    ? params
    : (params && typeof params === 'object' ? [params as EChartsTooltipItem] : [])
  const valid = items.filter(item => item !== null && typeof item === 'object')
  if (!valid.length) return ''
  const first = valid[0]!
  const header = String(first.axisValueLabel ?? first.axisValue ?? first.name ?? '')
  const lines = valid.map(item => {
    const marker = typeof item.marker === 'string' ? item.marker : ''
    const idx = typeof item.dataIndex === 'number' ? item.dataIndex : -1
    const rawVal = typeof item.value === 'number'
      ? item.value
      : (item.data && typeof item.data === 'object' && typeof (item.data as { value?: unknown }).value === 'number'
        ? (item.data as { value: number }).value
        : null)
    const display = (idx >= 0 ? displayValues[idx] : undefined)
      ?? (rawVal === null || !Number.isFinite(rawVal) ? '暂无数据' : `${formatChartValue(rawVal, unit)}${unit ? ` ${unit}` : ''}`)
    return `<div>${marker}<strong>${escapeHtml(display)}</strong></div>`
  })
  return `<div style="font-variant-numeric:tabular-nums">${header ? `<div style="margin-bottom:4px">${escapeHtml(header)}</div>` : ''}${lines.join('')}</div>`
}
