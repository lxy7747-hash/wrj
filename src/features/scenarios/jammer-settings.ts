import type { Jammer, JammerBandParam } from '../../contracts/domain-models'

/** 国际海里与合同米制字段的换算；jammer_param 的触发/释放半径按海里写出。 */
export const METERS_PER_NAUTICAL_MILE = 1852
export const METERS_PER_KILOMETER = 1000
/** 界面按 km 编辑探测、干扰与释放范围（1～100 km），合同单位仍为米。 */
export const JAMMER_RANGE_METERS = { min: METERS_PER_KILOMETER, max: 100 * METERS_PER_KILOMETER }
/** 释放范围缺省比干扰范围多 5 海里（文档默认触发 30、释放 35 海里）。 */
export const JAMMER_RELEASE_MARGIN_METERS = 5 * METERS_PER_NAUTICAL_MILE
/** V1.2 GNZB-15 / XNZB-10：界面按 dBm 档位设置，合同仍保存 W。 */
export const JAMMER_POWER_DBM = { min: -10, max: 60, step: 5 } as const
/** 场景配置弹框与执行侧共用同一上限（60 dBm / 1000 W），避免出现"可保存但无法启扰"的配置。 */
export const JAMMER_EDITOR_POWER_DBM = { min: -10, max: 60, step: 5 } as const
export const JAMMER_MAX_POWER_DBW = 30
export const JAMMER_MAX_POWER_WATTS = 1000
export type JammerPowerUnit = 'W' | 'dBW'
export const wattsToDbm = (watts: number): number => 10 * Math.log10(watts * 1000)
export const dbmToWatts = (dbm: number): number => 10 ** ((dbm - 30) / 10)
export const wattsToDbw = (watts: number): number => 10 * Math.log10(watts)
export const dbwToWatts = (dbw: number): number => 10 ** (dbw / 10)
/** 将合同瓦特值换算为界面展示用的 dBW 数值（保留两位小数）；非正数返回 undefined。 */
export function wattsToDisplayDbw(watts: number): number | undefined {
  return Number.isFinite(watts) && watts > 0 ? Number(wattsToDbw(watts).toFixed(2)) : undefined
}
/** 将界面输入的 dBW 数值换算为合同瓦特值（去除浮点尾差）。 */
export function dbwInputToWatts(dbw: number): number {
  return Number(dbwToWatts(dbw).toPrecision(12))
}
/** 按指定单位（W / dBW）格式化干扰功率展示文本。 */
export function formatJammerPowerValue(watts: number | null | undefined, unit: JammerPowerUnit = 'W'): string {
  if (watts == null || !Number.isFinite(watts)) return '暂无数据'
  if (watts <= 0) return '0 W'
  if (unit === 'dBW') return `${Number(wattsToDbw(watts).toFixed(2))} dBW`
  return `${Number(watts.toPrecision(6))} W`
}
/** 与 LinkCalcManager 插件一致的干扰辐射功率（dBW）换算：功率(dBW) + 天线增益(dBi) - 发射损耗(dB)。 */
export function computeJammerEirpDbwFromDbw(powerDbw: number, antennaGainDbi: number, txLossDb = 0): number {
  return Number((powerDbw + antennaGainDbi - txLossDb).toFixed(2))
}
/** 按 dBm 功率计算干扰辐射功率（dBW）：功率(dBm) - 30 + 天线增益(dBi) - 发射损耗(dB)。 */
export function computeJammerEirpDbw(powerDbm: number, antennaGainDbi: number, txLossDb = 0): number {
  return Number((powerDbm - 30 + antennaGainDbi - txLossDb).toFixed(2))
}
/** 按瓦特功率计算干扰辐射功率（dBW）：10·log10(功率 W) + 天线增益(dBi) - 发射损耗(dB)。 */
export function computeJammerEirpDbwFromWatts(powerW: number, antennaGainDbi: number, txLossDb = 0): number {
  return Number((10 * Math.log10(powerW) + antennaGainDbi - txLossDb).toFixed(2))
}
function isPowerDbmInRange(value: unknown, range: { min: number; max: number; step: number }): value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false
  const { min, max, step } = range
  const tier = min + Math.round((value - min) / step) * step
  return tier >= min && tier <= max && Math.abs(value - tier) <= 1e-6
}
export function isControlledPowerDbm(value: unknown): value is number {
  return isPowerDbmInRange(value, JAMMER_POWER_DBM)
}
export function isJammerEditorPowerDbm(value: unknown): value is number {
  return isPowerDbmInRange(value, JAMMER_EDITOR_POWER_DBM)
}
/** -10～+60 dBm、步长 5 dB 的 15 个受控功率档位（dBm），供界面下拉与校验复用。 */
export const JAMMER_POWER_DBM_TIERS: readonly number[] = Array.from(
  { length: Math.round((JAMMER_POWER_DBM.max - JAMMER_POWER_DBM.min) / JAMMER_POWER_DBM.step) + 1 },
  (_, index) => JAMMER_POWER_DBM.min + index * JAMMER_POWER_DBM.step,
)
/** 判定合同瓦数是否落在受控 dBm 档位上；控制命令前后端使用同一容差。 */
export function isControlledPowerWatts(watts: unknown): watts is number {
  if (typeof watts !== 'number' || !Number.isFinite(watts) || watts <= 0) return false
  return isControlledPowerDbm(wattsToDbm(watts))
}
/** XNZB-10：宽带压制干扰带宽须在 10～100 MHz 内可设（大纲用到 30 / 40 / 50 MHz）。 */
export const BARRAGE_BANDWIDTH_OPTIONS_MHZ = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100] as const
/** 场景干扰编辑弹框的宽带快捷按钮（单行精简常用档位，其余值直接手动输入）。 */
export const BARRAGE_BANDWIDTH_PRESETS_MHZ = [10, 30, 50, 100] as const
/** 瞄准式带宽档位：XNZB-05 用 20 MHz、功能用例用 30 MHz；保留 5 MHz 兼容旧场景。 */
export const SPOT_BANDWIDTH_OPTIONS_MHZ = [5, 10, 20, 30, 50] as const
/** 瞄准式缺省带宽；仅用于旧场景缺字段时的回退，不限制新填值。 */
export const SPOT_BANDWIDTH_MHZ = 5

/** 地面干扰站默认三组宽带频段：20 GHz（卫通）、2.3 GHz（C 波段）、8.2 GHz（微波），带宽均为 10 MHz。 */
export const JAMMER_DEFAULT_BANDS: readonly ResolvedJammerBandParam[] = [
  { frequency: 20_000, bandwidth: 10, mode: 'BARRAGE', spotBandwidthMHz: 0, sweepDutyCycle: 0 },
  { frequency: 2_300, bandwidth: 10, mode: 'BARRAGE', spotBandwidthMHz: 0, sweepDutyCycle: 0 },
  { frequency: 8_200, bandwidth: 10, mode: 'BARRAGE', spotBandwidthMHz: 0, sweepDutyCycle: 0 },
]

/** 地面干扰站默认参数：10 W（10 dBW）、20 GHz / 10 MHz，探测 20 / 干扰 15 / 释放 16 海里。 */
export const JAMMER_DEFAULTS = {
  defaultPower: 10, frequency: 20_000, bandwidth: 10,
  detectionRange: 20 * METERS_PER_NAUTICAL_MILE,
  jammingRange: 15 * METERS_PER_NAUTICAL_MILE, releaseRange: 16 * METERS_PER_NAUTICAL_MILE,
}

/** 干扰设备链路计算默认字段；不改写旧场景中的已存值。默认 10 W + 0 dBi - 0 dB = 10 dBW。 */
export const JAMMER_CALC_DEFAULTS = {
  radarFrequency: 2400, radarBandwidth: 1, radarPower: 1000,
  noiseFigureDb: 3, gtDbk: -12, eirpDbw: 10, antennaGainDbi: 0, txLossDb: 0, sweepDutyCycle: 0.1,
} as const
export type ResolvedJammerBandParam = Required<JammerBandParam>

/** 读取干扰武器频段列表；旧场景缺省时由顶层字段回退为完整单频段副本。 */
export function readJammerBands(
  jammer: Pick<Jammer, 'frequency' | 'bandwidth' | 'weaponBands'> & Partial<Pick<Jammer, 'type' | 'sweepDutyCycle'>>,
): ResolvedJammerBandParam[] {
  const fallbackMode: Jammer['type'] = jammer.type ?? 'BARRAGE'
  const fallbackSweepDuty = jammer.sweepDutyCycle ?? JAMMER_CALC_DEFAULTS.sweepDutyCycle
  const normalize = (band: JammerBandParam): ResolvedJammerBandParam => {
    const mode = band.mode ?? fallbackMode
    const spotBandwidthMHz = mode === 'SPOT'
      ? (band.spotBandwidthMHz ?? (Number.isFinite(band.bandwidth) && band.bandwidth > 0 ? band.bandwidth : SPOT_BANDWIDTH_MHZ))
      : (band.spotBandwidthMHz ?? 0)
    const sweepDutyCycle = mode === 'SWEEP'
      ? (band.sweepDutyCycle ?? fallbackSweepDuty)
      : (band.sweepDutyCycle ?? 0)
    return {
      frequency: band.frequency,
      bandwidth: band.bandwidth,
      mode,
      spotBandwidthMHz,
      sweepDutyCycle,
    }
  }
  if (Array.isArray(jammer.weaponBands) && jammer.weaponBands.length > 0) {
    return jammer.weaponBands.map(normalize)
  }
  return [normalize({ frequency: jammer.frequency, bandwidth: jammer.bandwidth })]
}

export function readJammerParameters(jammer: Jammer): Jammer & Record<keyof typeof JAMMER_CALC_DEFAULTS, number> & { weaponBands: ResolvedJammerBandParam[] } {
  return { ...JAMMER_CALC_DEFAULTS, ...jammer, weaponBands: readJammerBands(jammer) }
}

/** 读取释放范围；旧记录缺省时按干扰范围加 5 海里。 */
export function readJammerReleaseRange(jammer: { jammingRange: number; releaseRange?: number }): number {
  return jammer.releaseRange ?? jammer.jammingRange + JAMMER_RELEASE_MARGIN_METERS
}

/** 干扰节点为设备载体，不是被干扰目标；与宽带压制等干扰方式分开。 */
export function isJammerPlatformType(type: unknown): boolean {
  return type === 'GROUND_JAMMER_DETECTION_STATION' || type === 'AIRBORNE_JAMMER_PLATFORM'
}
