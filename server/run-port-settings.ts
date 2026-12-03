import type { RunPort, RunPortSettings } from '../src/features/situation/run-port-settings.js'

export const isRunPortRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const numeric = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v : undefined

/** 只采用运行包实际写入 port_params 的值，保留模板取值和生成时的覆盖顺序。 */
export function snapshotRunPorts(manifest: unknown, runId: string, scenarioId: string, revision: number): RunPortSettings | undefined {
  if (!isRunPortRecord(manifest) || manifest.scenarioId !== scenarioId || manifest.revision !== revision
    || !Array.isArray(manifest.platforms) || !isRunPortRecord(manifest.executionStatus) || !Array.isArray(manifest.executionStatus.portAdoption)) return
  const platforms = manifest.platforms.filter(isRunPortRecord)
  const direct = Array.isArray(manifest.devices) ? manifest.devices.filter(isRunPortRecord).filter(d => !d.relayPlatformId) : []
  const ports: RunPort[] = []
  for (const item of manifest.executionStatus.portAdoption) {
    if (!isRunPortRecord(item) || item.outputStatus === 'NOT_EMITTED' || typeof item.platformType !== 'string' || typeof item.port !== 'string'
      || !isRunPortRecord(item.portParams) || !isRunPortRecord(item.portParams.adoptedValue)) continue
    const { transmitter, receiver } = item.portParams.adoptedValue
    const tx = isRunPortRecord(transmitter) ? transmitter : {}, rx = isRunPortRecord(receiver) ? receiver : {}
    const platformIds = platforms.flatMap(p => p.generatedType === item.platformType && typeof p.platformId === 'string' ? [p.platformId] : [])
    if (!platformIds.length) continue
    const links = (side: 'source' | 'target') => direct.flatMap(d => {
      const end = d[side]
      return isRunPortRecord(end) && end.platformType === item.platformType && end.deviceId === item.port && typeof d.linkId === 'string' ? [d.linkId] : []
    })
    ports.push({ port: item.port, platformIds, directTxLinks: links('source'), directRxLinks: links('target'),
      bandwidthMHz: numeric(tx.bandwidth_mhz), noiseFigureDb: numeric(rx.noise_figure_dB), gtDbk: numeric(rx.G_T_dBK) ?? null,
      txPeakGainDb: numeric(tx.peak_gain_dB), rxPeakGainDb: numeric(rx.peak_gain_dB) })
  }
  return { runId, ports }
}
