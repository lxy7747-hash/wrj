import type { EngineLinkSegment } from '../../contracts/domain-models'

export interface RunPort {
  port: string
  platformIds: string[]
  directTxLinks: string[]
  directRxLinks: string[]
  bandwidthMHz?: number
  noiseFigureDb?: number
  /** 旧快照缺少此键，null 表示接收端口没有记录 G/T。 */
  gtDbk?: number | null
  txPeakGainDb?: number
  rxPeakGainDb?: number
}

export interface RunPortSettings { runId: string; ports: RunPort[] }

export function isRunPortSettings(value: unknown, runId: string | undefined): value is RunPortSettings {
  if (!runId || !value || typeof value !== 'object') return false
  const settings = value as Partial<RunPortSettings>
  const ids = (v: unknown) => Array.isArray(v) && v.every(id => typeof id === 'string' && id.length > 0)
  return settings.runId === runId && Array.isArray(settings.ports) && settings.ports.every(p =>
    p && typeof p.port === 'string' && p.port.length > 0 && ids(p.platformIds) && ids(p.directTxLinks) && ids(p.directRxLinks)
    && (p.gtDbk == null || Number.isFinite(p.gtDbk))
    && [p.bandwidthMHz, p.noiseFigureDb, p.txPeakGainDb, p.rxPeakGainDb].every(n => n === undefined || Number.isFinite(n)))
}

type Endpoints = Pick<EngineLinkSegment, 'sourcePlatformId' | 'sourcePort' | 'targetPlatformId' | 'targetPort'>
export function segmentPortSettings(settings: RunPortSettings | undefined, linkId: string, segment?: Endpoints) {
  function findPort(id: string | null | undefined, name: string | null | undefined, direction: 'directTxLinks' | 'directRxLinks') {
    if (id && name) return settings?.ports.find(p => p.port === name && p.platformIds.includes(id))
    // 缺少端点信息时，只有已登记的直连链路可以唯一确定该端口。
    return settings?.ports.find(p => p[direction].includes(linkId) && (!id || p.platformIds.includes(id)) && (!name || p.port === name))
  }
  const tx = findPort(segment?.sourcePlatformId, segment?.sourcePort, 'directTxLinks')
  const rx = findPort(segment?.targetPlatformId, segment?.targetPort, 'directRxLinks')
  return { bandwidthMHz: tx?.bandwidthMHz, noiseFigureDb: rx?.noiseFigureDb, gtDbk: rx?.gtDbk, txPeakGainDb: tx?.txPeakGainDb, rxPeakGainDb: rx?.rxPeakGainDb }
}
