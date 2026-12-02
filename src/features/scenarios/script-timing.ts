/** 只读取预览 TXT 的时序指令；行号相对传入的文件内容，从零开始。 */
export interface ScriptTimingLine {
  category: 'timeline' | 'motion' | 'communication'
  label: string
  value: string
  platform?: string
}

const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')
const units: Record<string, [string, number]> = {
  s: ['秒', 1], sec: ['秒', 1], min: ['分钟', 60], hr: ['小时', 3600], ms: ['毫秒', 0.001],
}

export function readScriptTiming(lines: readonly string[]): Map<number, ScriptTimingLine> {
  const rows = new Map<number, ScriptTimingLine>()
  let platform = ''
  let scope: 'motion' | 'communication' | undefined
  const dates: Array<{ index: number; iso: string }> = []
  const times: Array<{ index: number; clock: string }> = []
  const ends: Array<{ index: number; seconds: number; duration: string }> = []
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim()
    if (/^platform(?:_type)?\s/u.test(line)) platform = line.split(/\s+/u)[1]!
    else if (/^end_platform(?:_type)?$/u.test(line)) { platform = ''; scope = undefined }
    else if (/^(?:add\s+)?mover\s/u.test(line)) scope = 'motion'
    else if (/^(?:add\s+)?processor\s/u.test(line)) scope = /^(?:add\s+)?processor\s+link_calc\b/u.test(line) ? 'communication' : undefined
    else if (/^end_(?:mover|processor)$/u.test(line)) scope = undefined
    else if (/^(?:update_interval|end_time)\s/u.test(line)) {
      const match = /^(\w+)\s+(\d+(?:\.\d+)?(?:e[+-]?\d+)?)\s+([a-z]+)$/iu.exec(line)
      const unit = match && units[match[3]!.toLowerCase()]
      if (!match || !unit) continue
      const duration = match[2] + ' ' + unit[0]
      if (match[1] === 'end_time') {
        ends.push({ index, seconds: Number(match[2]) * unit[1], duration })
        rows.set(index, { category: 'timeline', label: '仿真总时长', value: duration })
      } else if (scope) {
        rows.set(index, { category: scope, label: scope === 'motion' ? '平台运动更新步长' : '链路计算周期', value: duration, platform })
      }
    } else if (line.startsWith('start_date ')) {
      const match = /^start_date\s+([a-z]{3})\s+(\d{1,2})\s+(\d{4})$/iu.exec(line)
      if (!match) continue
      const month = months.indexOf(match[1]!.toLowerCase()) + 1
      const iso = [match[3], String(month).padStart(2, '0'), match[2]!.padStart(2, '0')].join('-')
      const day = new Date(iso + 'T00:00:00Z')
      if (!Number.isFinite(day.getTime()) || !day.toISOString().startsWith(iso)) continue
      dates.push({ index, iso })
      rows.set(index, { category: 'timeline', label: '仿真开始日期', value: iso + ' UTC' })
    } else if (line.startsWith('start_time ')) {
      const match = /^start_time\s+((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)$/u.exec(line)
      if (match) times.push({ index, clock: match[1]! })
    }
  }
  if (dates.length === 1 && times.length === 1) {
    const date = dates[0]!, time = times[0]!
    const start = { category: 'timeline', label: '仿真开始时刻', value: date.iso + ' ' + time.clock + ' UTC' } as const
    rows.set(date.index, start)
    rows.set(time.index, start)
    if (ends.length === 1) {
      const end = ends[0]!
      const at = new Date(Date.parse(date.iso + 'T' + time.clock + 'Z') + end.seconds * 1000)
      if (Number.isFinite(at.getTime())) {
        const stamp = at.toISOString().replace('T', ' ').replace(/(?:\.000)?Z$/u, ' UTC')
        rows.set(end.index, { category: 'timeline', label: '仿真结束时刻', value: stamp + '（总时长 ' + end.duration + '）' })
      }
    }
  }
  return rows
}
