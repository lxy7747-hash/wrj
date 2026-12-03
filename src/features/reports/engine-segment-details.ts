import type { EngineLinkSegment } from '../../contracts/domain-models'
import type { RunPort } from '../situation/run-port-settings'

const BEYOND_LOS_PATTERN = /beyond[\s_-]+line[\s_-]+of[\s_-]+sight/iu
const BEYOND_LOS_REPLACE_PATTERN = /beyond[\s_-]+line[\s_-]+of[\s_-]+sight/giu

/** 判断引擎链路段错误信息是否属于明确的“超视距”中断。 */
export function isBeyondLineOfSightError(error: string | null | undefined): boolean {
  return typeof error === 'string' && BEYOND_LOS_PATTERN.test(error)
}

/** 将引擎链路段错误信息中的常见英文原因转换为中文（如 beyond line-of-sight → 超视距）。 */
export function formatEngineSegmentError(error: string | null | undefined): string {
  if (typeof error !== 'string') return ''
  const trimmed = error.trim()
  if (!trimmed) return ''
  return trimmed.replace(BEYOND_LOS_REPLACE_PATTERN, '超视距')
}

const value = (raw: string | number | null | undefined) => raw == null || raw === '' ? '暂无数据' : String(raw)

export type ConfiguredCarrier = Pick<RunPort, 'bandwidthMHz' | 'noiseFigureDb' | 'gtDbk' | 'txPeakGainDb' | 'rxPeakGainDb'>

function configuredGain({ txPeakGainDb: tx, rxPeakGainDb: rx }: ConfiguredCarrier) {
  if (tx === rx) return tx
  return [tx == null ? '' : `发射 ${frameParameterText(tx)}`, rx == null ? '' : `接收 ${frameParameterText(rx)}`].filter(Boolean).join(' / ')
}

function withConfiguredValue(reported: number | null | undefined, configured?: string | number) {
  return reported ?? (configured == null ? undefined : `${frameParameterText(configured)}（配置值）`)
}

export function frameCommunicationRows(input?: Partial<EngineLinkSegment['inputTrace']>, distanceM?: number | null, configured: ConfiguredCarrier = {}) {
  return [
    ['载波频率（GHz）', input?.frequencyGHz], ['载波带宽（MHz）', withConfiguredValue(input?.bandwidthMHz, configured.bandwidthMHz)],
    ['等效全向辐射功率（dBW）', input?.eirpDbw], ['天线峰值增益（dB）', withConfiguredValue(input?.peakGainDb, configuredGain(configured))],
    ['接收机噪声系数（dB）', withConfiguredValue(input?.noiseFigureDb, configured.noiseFigureDb)], ['链路速率（Mbit/s）', input?.dataRateMbps],
    ['链路段传输距离（km）', distanceM == null ? null : distanceM / 1000],
  ] as const
}

export function frameParameterText(raw: number | string | null | undefined) {
  return value(typeof raw === 'number' ? Number(raw.toPrecision(12)) : raw)
}

function displayLossDb(db: number | null | undefined): string {
  if (db == null) return '暂无数据'
  if (db !== 0 && Math.abs(db) < 0.001) return db.toExponential(2)
  return String(Number(db.toFixed(3)))
}

export function engineSegmentLossRows(
  losses: EngineLinkSegment['losses'],
  { showMissingCombined = false, fullPrecision = false } = {},
): string[][] {
  const format = fullPrecision ? value : displayLossDb
  return [
    ['自由空间损耗（dB）', format(losses.freeSpaceDb)], ['海面多径损耗（dB）', format(losses.seaMultipathDb)],
    ['大气损耗（dB）', format(losses.atmosphericDb)], ['雨衰损耗（dB）', format(losses.rainDb)],
    ['云衰损耗（dB）', format(losses.cloudDb)],
    ...(showMissingCombined || losses.cloudRainDb !== null || (losses.rainDb == null && losses.cloudDb == null)
      ? [['云雨合并损耗（dB）', format(losses.cloudRainDb)]]
      : []),
    ['干扰损耗（dB）', format(losses.jammingDb)], ['总复合损耗（dB）', format(losses.totalDb)],
  ]
}

export function engineSegmentInputRows(segment: EngineLinkSegment): string[][] {
  const input = segment.inputTrace
  return [
    ['频率（GHz）', value(input.frequencyGHz)], ['数据率（Mbit/s）', value(input.dataRateMbps)],
    ['发射辐射功率（dBW）', value(input.eirpDbw)], ['G/T（dB/K）', value(input.gtDbk)],
  ]
}

export function engineSegmentQualityDetails(segment: EngineLinkSegment): Array<{ title: string; rows: string[][] }> {
  return [
    { title: '损耗明细', rows: engineSegmentLossRows(segment.losses, { fullPrecision: true }) },
    { title: '通信参数', rows: [
      ...engineSegmentInputRows(segment),
      ['抗干扰余量（dB）', value(segment.quality.marginDb)],
      ...(segment.quality.delayMs != null || segment.quality.delay == null ? [['时延（ms）', value(segment.quality.delayMs)]] : []),
      ...(segment.quality.delay != null ? [['时延（原值，单位待确认）', value(segment.quality.delay)]] : []),
    ] },
  ]
}

/** 页面与导出使用相同的源值说明；未确认的量不推算、不补零。 */
export function engineSegmentDetails(segment: EngineLinkSegment): Array<{ title: string; rows: string[][] }> {
  return [
    { title: '链路信息', rows: [
      ['引擎原始状态', value(segment.engineStatus)], ['传输距离（m）', value(segment.distanceM)],
      ['错误信息', value(segment.error ? formatEngineSegmentError(segment.error) : segment.error)],
    ] },
    ...engineSegmentQualityDetails(segment),
    { title: '干扰来源（计算输入）', rows: segment.inputTrace.jammers.length ? segment.inputTrace.jammers.map(jammer => [
      value(jammer.jammerName),
      `距离 ${value(jammer.distanceM)} m；EIRP ${value(jammer.eirpDbw)} dBW；损耗 ${value(jammer.lossDb)} dB${jammer.frequencyGHz == null ? '' : `；频段 ${value(jammer.frequencyGHz)} GHz`}`,
    ]) : [['干扰来源', '本帧未提供']] },
  ]
}
