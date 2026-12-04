import type { HotLinkChainParams, HotLinkSettings, HotLinkTrafficItem, HotLinkTrafficType, Link, LinkDirection } from '../../contracts/domain-models'

/** 前向/返向热链支持的 link_calc traffic_type 业务类型选项。 */
export const HOT_LINK_TRAFFIC_TYPE_OPTIONS: Record<'forward' | 'reverse', ReadonlyArray<{ value: HotLinkTrafficType; label: string }>> = {
  forward: [
    { value: 'kForwardSituation', label: '态势信息' },
    { value: 'kForwardTarget', label: '目标指令' },
  ],
  reverse: [
    { value: 'kReturnReconVideo', label: '侦察信息' },
    { value: 'kReturnReconStatus', label: '状态信息' },
  ],
}

/** 各业务类型的默认数据量（bit）与传输频次（次/秒），对齐 1112 模板基准。 */
export const HOT_LINK_TRAFFIC_ITEM_DEFAULTS: Record<HotLinkTrafficType, Readonly<{
  dataVolumeBits: number
  transFrequencyHz: number
}>> = {
  kForwardSituation: { dataVolumeBits: 256, transFrequencyHz: 5 },
  kForwardTarget: { dataVolumeBits: 256, transFrequencyHz: 10 },
  kReturnReconVideo: { dataVolumeBits: 4096, transFrequencyHz: 5 },
  kReturnReconStatus: { dataVolumeBits: 256, transFrequencyHz: 10 },
}

/** 单条热链 4 项业务参数的默认基准（与 1112 模板一致）。 */
export const HOT_LINK_PARAM_DEFAULTS: Record<'forward' | 'reverse', Readonly<{
  trafficTypes: readonly HotLinkTrafficType[]
  dataVolumeBits: number
  transFrequencyHz: number
  rateBps: number
}>> = {
  forward: {
    trafficTypes: ['kForwardSituation', 'kForwardTarget'],
    dataVolumeBits: 256,
    transFrequencyHz: 5,
    rateBps: 16_000_000,
  },
  reverse: {
    trafficTypes: ['kReturnReconVideo', 'kReturnReconStatus'],
    dataVolumeBits: 4096,
    transFrequencyHz: 5,
    rateBps: 16_000_000,
  },
}

const VALID_HOT_LINK_TRAFFIC_TYPES = new Set<string>([
  ...HOT_LINK_TRAFFIC_TYPE_OPTIONS.forward.map(item => item.value),
  ...HOT_LINK_TRAFFIC_TYPE_OPTIONS.reverse.map(item => item.value),
])

/**
 * 热链配置（全局）：每条热链是首尾相接的链路编号序列，后一条链路的源节点必须是前一条的目标节点。
 * 热链只来自场景中的显式配置，不按链路自动生成；生成器据此逐跳写出 {platform, inPort, outPort}，
 * 端口即各链路在该平台上的通信设备。
 */

type ChainLink = Pick<Link, 'id' | 'type' | 'sourcePlatformId' | 'targetPlatformId' | 'direction'>

/** 可选的中文名解析器；不传时回退为编号，保持共享校验/生成器原有提示。 */
export type HotLinkLabelers = { link?: (id: string) => string; platform?: (id: string) => string }

/**
 * 检查一条热链是否首尾相接；返回中文错误原因，合法时返回 null。
 * @param chain 链路编号序列。
 * @param links 场景链路。
 * @param direction 热链所在列表的方向，链路方向必须一致。
 * @param labelers 可选的中文名解析器，界面用于把编号换成平台名/链路名。
 */
export function hotLinkChainError(chain: readonly string[], links: readonly ChainLink[], direction: LinkDirection, labelers?: HotLinkLabelers): string | null {
  const linkName = (id: string) => labelers?.link?.(id) ?? id
  const platformName = (id: string) => labelers?.platform?.(id) ?? id
  if (chain.length === 0) return '热链至少需要一条链路。'
  if (new Set(chain).size !== chain.length) return '同一条热链不能重复使用链路。'
  let previous: ChainLink | undefined
  for (const id of chain) {
    const link = links.find(item => item.id === id)
    if (link === undefined) return `热链引用的链路 ${linkName(id)} 不存在。`
    if (link.direction !== direction) return `链路 ${linkName(id)} 的方向与热链方向不一致。`
    if (previous !== undefined && previous.targetPlatformId !== link.sourcePlatformId) {
      return `链路 ${linkName(id)} 的源节点 ${platformName(link.sourcePlatformId)} 与上一跳的目标节点 ${platformName(previous.targetPlatformId)} 不相接。`
    }
    previous = link
  }
  return null
}

function normalizeHotLinkParam(param: HotLinkChainParams | null | undefined): HotLinkChainParams | null {
  if (!param || typeof param !== 'object') return null
  const next: HotLinkChainParams = {}
  if (Array.isArray(param.traffics)) {
    const seen = new Set<HotLinkTrafficType>()
    const items: HotLinkTrafficItem[] = []
    for (const raw of param.traffics) {
      if (!raw || typeof raw !== 'object') continue
      if (typeof raw.trafficType !== 'string' || !VALID_HOT_LINK_TRAFFIC_TYPES.has(raw.trafficType)) continue
      const trafficType = raw.trafficType as HotLinkTrafficType
      if (seen.has(trafficType)) continue
      seen.add(trafficType)
      const item: HotLinkTrafficItem = { trafficType }
      if (typeof raw.dataVolumeBits === 'number' && Number.isFinite(raw.dataVolumeBits)) item.dataVolumeBits = raw.dataVolumeBits
      if (typeof raw.transFrequencyHz === 'number' && Number.isFinite(raw.transFrequencyHz)) item.transFrequencyHz = raw.transFrequencyHz
      if (typeof raw.rateBps === 'number' && Number.isFinite(raw.rateBps)) item.rateBps = raw.rateBps
      items.push(item)
    }
    if (items.length > 0) next.traffics = items
  }
  if (Array.isArray(param.trafficTypes)) {
    const types = [...new Set(param.trafficTypes.filter((item): item is HotLinkTrafficType => typeof item === 'string' && VALID_HOT_LINK_TRAFFIC_TYPES.has(item)))]
    if (types.length > 0) next.trafficTypes = types
  }
  if (typeof param.dataVolumeBits === 'number' && Number.isFinite(param.dataVolumeBits)) next.dataVolumeBits = param.dataVolumeBits
  if (typeof param.rateBps === 'number' && Number.isFinite(param.rateBps)) next.rateBps = param.rateBps
  else if (typeof param.rateMbps === 'number' && Number.isFinite(param.rateMbps)) next.rateMbps = param.rateMbps
  if (typeof param.transFrequencyHz === 'number' && Number.isFinite(param.transFrequencyHz)) next.transFrequencyHz = param.transFrequencyHz
  return Object.keys(next).length > 0 ? next : null
}

/** 深拷贝热链参数列表并裁掉尾部空项；全为空时返回 undefined，保持旧场景 JSON 整洁。 */
export function cloneHotLinkParams(
  params: readonly (HotLinkChainParams | null | undefined)[] | undefined,
  maxLength?: number,
): (HotLinkChainParams | null)[] | undefined {
  if (!Array.isArray(params)) return undefined
  const limit = maxLength === undefined ? params.length : Math.min(params.length, maxLength)
  const cloned = Array.from({ length: limit }, (_, index) => normalizeHotLinkParam(params[index]))
  while (cloned.length > 0 && cloned[cloned.length - 1] === null) cloned.pop()
  return cloned.some(item => item !== null) ? cloned : undefined
}

/**
 * 读取热链配置；未配置时返回空配置（由用户显式添加热链），返回值始终是副本。
 * @param value 场景中的热链设置。
 */
export function readHotLinks(value?: HotLinkSettings): HotLinkSettings {
  if (value !== undefined) {
    const forward = value.forward.map(chain => [...chain])
    const reverse = value.reverse.map(chain => [...chain])
    const forwardParams = cloneHotLinkParams(value.forwardParams, forward.length)
    const reverseParams = cloneHotLinkParams(value.reverseParams, reverse.length)
    return {
      forward,
      reverse,
      ...(forwardParams ? { forwardParams } : {}),
      ...(reverseParams ? { reverseParams } : {}),
    }
  }
  return { forward: [], reverse: [] }
}
