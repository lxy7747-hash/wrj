<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { HotLinkChainParams, HotLinkSettings, HotLinkTrafficItem, HotLinkTrafficType, Link, LinkCalcSettings, LinkType, Platform, SatelliteType, ScenarioLinkSettings } from '../../contracts/domain-models'
import { isConfiguredLinkEnabled, LINK_DECISION_DEFAULTS, readLinkSettings } from '../../features/scenarios/link-settings'
import { cloneHotLinkParams, HOT_LINK_PARAM_DEFAULTS, HOT_LINK_TRAFFIC_ITEM_DEFAULTS, HOT_LINK_TRAFFIC_TYPE_OPTIONS, hotLinkChainError, readHotLinks } from '../../features/scenarios/hot-links'
import {
  CHANNEL_ENCODING_OPTIONS,
  JAMMING_RANGE_KM,
  LINK_CALC_DEFAULTS,
  readLinkCalcSettings,
  readTrafficDistanceSettings,
  TRAFFIC_DISTANCE_DEFAULTS,
  TRAFFIC_DISTANCE_FIELDS,
  type TrafficDistanceKey,
} from '../../features/scenarios/link-calc-defaults'
import { scenarioPlatformLabel } from '../../features/scenarios/scenario-basic'

const props = withDefaults(defineProps<{
  modelValue?: ScenarioLinkSettings
  dialogVisible?: boolean
  platforms: Platform[]
  links?: Link[]
  disabled: boolean
  typeOptions: readonly { value: LinkType; label: string }[]
  /** 父页将完整校验路径转换为本面板相对路径后传入，供字段下方即时展示。 */
  fieldMessage?: (relativeFieldPath: string) => string
}>(), { links: () => [] })
const emit = defineEmits<{
  'update:modelValue': [value: ScenarioLinkSettings]
  'update:dialogVisible': [visible: boolean]
}>()
const settings = computed(() => readLinkSettings({ platforms: props.platforms, linkSettings: props.modelValue }))
const satellites = [{ value: 'TIANTONG', label: '天通卫星' }] as const

/** 选择或停用本场景的通信卫星（当前仅保留天通卫星）；同步底层开关且不删除卫星实体。 */
function selectSatellite(type?: SatelliteType | ''): void {
  if (props.disabled) return
  if (!type) {
    emit('update:modelValue', { ...settings.value, enabledSatellites: { TIANTONG: false } })
    return
  }
  if (!props.platforms.some(p => p.type === 'COMMUNICATION_SATELLITE' && p.satelliteType === type)) return
  emit('update:modelValue', { ...settings.value, enabledSatellites: { TIANTONG: true } })
}

/** 保存冷却秒数；清空值保留为非法数值供整体校验阻断，避免静默改回默认值。 */
function setCooldown(value: number | undefined): void {
  if (!props.disabled) emit('update:modelValue', { ...settings.value, switchCooldownS: value ?? Number.NaN })
}

/** 保存连续稳定检查次数；清空值保留为非法数值供整体校验阻断。 */
function setStableChecks(value: number | undefined): void {
  if (!props.disabled) emit('update:modelValue', { ...settings.value, switchStableChecks: value ?? Number.NaN })
}

const decisionFields = [
  { key: 'switchCooldownFrames', label: '切换冷却帧数', min: 0, step: 1 },
  { key: 'minimumGxbDb', label: '可用性 GXB 下限（dB）', step: 1 },
  { key: 'maximumBer', label: '可用性误码率上限', min: 0, max: 1, step: 1e-6 },
  { key: 'minimumGxbImprovementDb', label: '切换 GXB 最少改善（dB）', min: 0, step: 1 },
  { key: 'minimumBerImprovementFactor', label: '切换误码率最少改善倍数', min: 1, step: 1 },
  { key: 'minimumSpatialIsolationDb', label: '候选空域隔离下限（dB）', min: 0, step: 1 },
] as const
const qualityThresholdFields = decisionFields.filter(field => field.key !== 'switchCooldownFrames')
const cooldownFramesField = decisionFields[0]

function setDecisionField(key: (typeof decisionFields)[number]['key'], value: number | undefined): void {
  if (!props.disabled) emit('update:modelValue', { ...settings.value, [key]: value ?? Number.NaN })
}

function setConsistency(value: string | number | boolean): void {
  if (!props.disabled) emit('update:modelValue', { ...settings.value, switchConsistencyCheck: value === true })
}

const linkCalc = computed(() => readLinkCalcSettings(settings.value.linkCalc))
const thresholdFields = [
  {
    key: 'emergencyThreshold',
    label: '紧急阈值',
    hint: '误码率达到或超过此值时，链路判定中断（DOWN）',
    presets: [1e-3, 1e-4, 1e-5, 1e-6],
  },
  {
    key: 'warningThreshold',
    label: '告警阈值',
    hint: '误码率达到此值且低于紧急阈值时，链路判定劣化告警（DEGRADED）',
    presets: [1e-4, 1e-5, 1e-6, 1e-7],
  },
  {
    key: 'valueThresholdBer',
    label: '质量阈值',
    hint: '链路余量与优选计算基准误码率（链路变黄/变红由告警与紧急阈值判定）',
    presets: [1e-5, 1e-6, 1e-7, 1e-8],
  },
] as const
type ThresholdKey = (typeof thresholdFields)[number]['key']
const thresholdRows = computed(() => thresholdFields.map(field => ({
  ...field,
  error: props.fieldMessage?.(`linkCalc.${field.key}`) ?? '',
})))
const manualThresholds = ref<Partial<Record<ThresholdKey, boolean>>>({})

function isThresholdEnabled(key: ThresholdKey): boolean {
  return manualThresholds.value[key] !== false || linkCalc.value[key] !== LINK_CALC_DEFAULTS[key]
    || Boolean(props.fieldMessage?.(`linkCalc.${key}`))
}

const customThresholdCount = computed(() => thresholdFields.filter(({ key }) => linkCalc.value[key] !== LINK_CALC_DEFAULTS[key]).length)

function toggleThreshold(key: ThresholdKey, enabled: string | number | boolean): void {
  if (props.disabled) return
  manualThresholds.value[key] = enabled === true
  if (enabled !== true && linkCalc.value[key] !== LINK_CALC_DEFAULTS[key]) {
    updateLinkCalc({ [key]: LINK_CALC_DEFAULTS[key] })
  }
}

watch(() => props.dialogVisible, (visible) => {
  if (!visible) manualThresholds.value = {}
})

/** 写回 link_calc 全局设置；首次编辑时把文档默认值一并写入。 */
function updateLinkCalc(patch: Partial<LinkCalcSettings>): void {
  if (!props.disabled) emit('update:modelValue', { ...settings.value, linkCalc: { ...linkCalc.value, ...patch } })
}

const trafficDistance = computed(() => readTrafficDistanceSettings(linkCalc.value.trafficDistance))
const clTrafficDistanceFields = TRAFFIC_DISTANCE_FIELDS.filter(field => field.group === 'cl_link')
const directTrafficDistanceFields = TRAFFIC_DISTANCE_FIELDS.filter(field => field.group === 'direct')
const customTrafficDistanceCount = computed(() => TRAFFIC_DISTANCE_FIELDS.filter(field => {
  const current = trafficDistance.value[field.key]
  return !Number.isFinite(current) || current !== TRAFFIC_DISTANCE_DEFAULTS[field.key]
}).length)

function setTrafficDistance(key: TrafficDistanceKey, value: number | undefined): void {
  updateLinkCalc({
    trafficDistance: {
      ...trafficDistance.value,
      [key]: value ?? Number.NaN,
    },
  })
}

function resetTrafficDistance(): void {
  if (props.disabled) return
  const nextCalc = { ...linkCalc.value }
  delete nextCalc.trafficDistance
  emit('update:modelValue', { ...settings.value, linkCalc: nextCalc })
}

/** 编辑结束后保存数值，空值或无法解析的输入交给整体校验。 */
function setThreshold(key: ThresholdKey, text: string): void {
  updateLinkCalc({ [key]: text.trim() === '' ? Number.NaN : Number(text) })
}

const thresholdDecimal = new Intl.NumberFormat('en-US', { useGrouping: false, maximumSignificantDigits: 21 })
function thresholdDisplay(value: number): string {
  return Number.isFinite(value) ? thresholdDecimal.format(value) : ''
}

/** 科学计数法短格式（如 1e-5、2.5e-6），便于在区间标尺、默认徽标与快捷档位中一眼辨识数量级。 */
function thresholdSci(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '—'
  if (value >= 0.01) return thresholdDecimal.format(value)
  const [mantissa, exp] = value.toExponential().split('e')
  const cleanMantissa = mantissa!.replace(/\.0+$/u, '').replace(/(\.\d*?[1-9])0+$/u, '$1')
  return `${cleanMantissa}e${Number(exp)}`
}

function isPresetWithinBounds(key: ThresholdKey, preset: number): boolean {
  const { emergencyThreshold, warningThreshold, valueThresholdBer } = linkCalc.value
  const valid = (value: number) => Number.isFinite(value) && value > 0 && value <= 1
  if (key === 'emergencyThreshold') {
    const min = valid(warningThreshold) ? warningThreshold : 0
    return preset >= min && preset <= 1
  }
  if (key === 'warningThreshold') {
    const min = valid(valueThresholdBer) ? valueThresholdBer : 0
    const max = valid(emergencyThreshold) ? emergencyThreshold : 1
    return preset >= min && preset <= max
  }
  const max = valid(warningThreshold) ? warningThreshold : 1
  return preset > 0 && preset <= max
}

function isPresetActive(key: ThresholdKey, preset: number): boolean {
  const current = linkCalc.value[key]
  return Number.isFinite(current) && Math.abs(current - preset) <= preset * 1e-9
}

function selectThresholdPreset(key: ThresholdKey, preset: number): void {
  if (props.disabled || !isPresetWithinBounds(key, preset)) return
  updateLinkCalc({ [key]: preset })
}

const thresholdScale = computed(() => {
  const { emergencyThreshold, warningThreshold, valueThresholdBer } = linkCalc.value
  const valid = (value: number) => Number.isFinite(value) && value > 0 && value <= 1
  const ordered = valid(emergencyThreshold) && valid(warningThreshold) && valid(valueThresholdBer)
    && emergencyThreshold >= warningThreshold && warningThreshold >= valueThresholdBer
  return {
    ordered,
    emergency: thresholdSci(emergencyThreshold),
    warning: thresholdSci(warningThreshold),
    quality: thresholdSci(valueThresholdBer),
  }
})

const thresholdRangeText = computed<Record<ThresholdKey, string>>(() => {
  const { emergencyThreshold, warningThreshold, valueThresholdBer } = linkCalc.value
  const bound = (value: number, label: string) => value > 0 && value <= 1 ? thresholdDisplay(value) : label
  const emergency = bound(emergencyThreshold, '紧急阈值')
  const warning = bound(warningThreshold, '告警阈值')
  const quality = bound(valueThresholdBer, '质量阈值')
  const reversedBounds = emergencyThreshold > 0 && valueThresholdBer <= 1 && valueThresholdBer > emergencyThreshold
  return {
    emergencyThreshold: `可填 ${warning}～1（含两端）`,
    warningThreshold: reversedBounds
      ? '质量阈值高于紧急阈值，请先调整其中一项。'
      : `可填 ${quality}～${emergency}（含两端）`,
    valueThresholdBer: `可填大于 0 且不大于 ${warning} 的数值`,
  }
})

const hotDirections = [{ key: 'forward', direction: 'FORWARD', label: '前向热链' },
  { key: 'reverse', direction: 'REVERSE', label: '返向热链' }] as const
/** 链路类型的中文兜底名，保证没有传入类型选项时也不显示英文枚举。 */
const LINK_TYPE_TEXT: Record<LinkType, string> = { SAT: '卫星', MICROWAVE: '微波', DATALINK: '数传', LASER: '激光', FIBER: '光纤' }
function typeText(type: LinkType): string {
  return props.typeOptions.find(option => option.value === type)?.label ?? LINK_TYPE_TEXT[type]
}
/** 参与本次场景的链路（链路启用且卫星可用）；热链逐跳下拉和快捷生成只用这些。 */
const enabledHotLinks = computed(() => props.links.filter(link => isConfiguredLinkEnabled(link, settings.value, props.platforms)))
const hotLinks = computed(() => readHotLinks(settings.value.hotLinks))
const hotLinkCount = computed(() => [...hotLinks.value.forward, ...hotLinks.value.reverse].filter(chain => chain.length > 0).length)

/** 写回整份热链配置。 */
function emitHotLinks(next: HotLinkSettings): void {
  if (props.disabled) return
  emit('update:modelValue', { ...settings.value, hotLinks: next })
}
function linkById(id: string): Link | undefined {
  return props.links.find(link => link.id === id)
}
function paramsKeyFor(key: 'forward' | 'reverse'): 'forwardParams' | 'reverseParams' {
  return key === 'forward' ? 'forwardParams' : 'reverseParams'
}
function writeChains(
  key: 'forward' | 'reverse',
  chains: string[][],
  params?: (HotLinkChainParams | null | undefined)[],
): void {
  const next = readHotLinks(settings.value.hotLinks)
  const pKey = paramsKeyFor(key)
  next[key] = chains
  const cleaned = cloneHotLinkParams(params ?? next[pKey], chains.length)
  if (cleaned) next[pKey] = cleaned
  else delete next[pKey]
  emitHotLinks(next)
}
function hotChainParams(key: 'forward' | 'reverse', index: number): HotLinkChainParams {
  return hotLinks.value[paramsKeyFor(key)]?.[index] ?? {}
}
/** 推导单条热链未显式填速率时的默认速率（bit/s）。 */
function defaultChainRateBps(direction: Link['direction'], chain: readonly string[]): number {
  const rates = chain
    .map(id => linkById(id))
    .map(link => (direction === 'REVERSE' ? link?.reverseDataRate : link?.forwardDataRate))
    .filter((rate): rate is number => typeof rate === 'number' && Number.isFinite(rate) && rate > 0)
  return rates.length > 0 ? Math.round(Math.min(...rates) * 1_000_000) : HOT_LINK_PARAM_DEFAULTS[direction === 'REVERSE' ? 'reverse' : 'forward'].rateBps
}
function defaultTrafficItem(
  trafficType: HotLinkTrafficType,
  direction: Link['direction'],
  chain: readonly string[],
): Required<HotLinkTrafficItem> {
  const base = HOT_LINK_TRAFFIC_ITEM_DEFAULTS[trafficType]
  return {
    trafficType,
    dataVolumeBits: base.dataVolumeBits,
    transFrequencyHz: base.transFrequencyHz,
    rateBps: defaultChainRateBps(direction, chain),
  }
}
function defaultChainParams(key: 'forward' | 'reverse', chain: readonly string[]): HotLinkChainParams {
  const direction = key === 'forward' ? 'FORWARD' : 'REVERSE'
  const firstType = HOT_LINK_PARAM_DEFAULTS[key].trafficTypes[0]!
  return {
    traffics: [defaultTrafficItem(firstType, direction, chain)],
  }
}
/** 读取单条热链的业务配置列表（兼容旧版顶层标量字段；未配置时返回 1 条默认业务）。 */
function hotChainTraffics(
  key: 'forward' | 'reverse',
  index: number,
  chain: readonly string[],
): Required<HotLinkTrafficItem>[] {
  const direction = key === 'forward' ? 'FORWARD' : 'REVERSE'
  const params = hotChainParams(key, index)
  const fallbackRate = defaultChainRateBps(direction, chain)
  if (params.traffics && params.traffics.length > 0) {
    return params.traffics.map(item => {
      const defaults = HOT_LINK_TRAFFIC_ITEM_DEFAULTS[item.trafficType]
      return {
        trafficType: item.trafficType,
        dataVolumeBits: typeof item.dataVolumeBits === 'number' && Number.isFinite(item.dataVolumeBits) ? item.dataVolumeBits : defaults.dataVolumeBits,
        transFrequencyHz: typeof item.transFrequencyHz === 'number' && Number.isFinite(item.transFrequencyHz) ? item.transFrequencyHz : defaults.transFrequencyHz,
        rateBps: typeof item.rateBps === 'number' && Number.isFinite(item.rateBps) ? item.rateBps : fallbackRate,
      }
    })
  }
  const legacyTypes = params.trafficTypes && params.trafficTypes.length > 0
    ? params.trafficTypes
    : HOT_LINK_PARAM_DEFAULTS[key].trafficTypes
  const legacyRate = typeof params.rateBps === 'number' && Number.isFinite(params.rateBps)
    ? params.rateBps
    : typeof params.rateMbps === 'number' && Number.isFinite(params.rateMbps)
      ? Math.round(params.rateMbps * 1_000_000)
      : fallbackRate
  return legacyTypes.map(trafficType => {
    const defaults = HOT_LINK_TRAFFIC_ITEM_DEFAULTS[trafficType]
    return {
      trafficType,
      dataVolumeBits: typeof params.dataVolumeBits === 'number' && Number.isFinite(params.dataVolumeBits) ? params.dataVolumeBits : defaults.dataVolumeBits,
      transFrequencyHz: typeof params.transFrequencyHz === 'number' && Number.isFinite(params.transFrequencyHz) ? params.transFrequencyHz : defaults.transFrequencyHz,
      rateBps: legacyRate,
    }
  })
}
function writeChainTraffics(
  key: 'forward' | 'reverse',
  index: number,
  items: HotLinkTrafficItem[],
): void {
  if (props.disabled) return
  const next = readHotLinks(settings.value.hotLinks)
  const chains = next[key]
  const pKey = paramsKeyFor(key)
  const params: (HotLinkChainParams | null)[] = Array.from({ length: chains.length }, (_, i) => (next[pKey]?.[i] ? { ...next[pKey]![i]! } : null))
  params[index] = items.length > 0 ? { traffics: items } : null
  writeChains(key, chains, params)
}
function canAddChainTraffic(key: 'forward' | 'reverse', index: number, chain: readonly string[]): boolean {
  return hotChainTraffics(key, index, chain).length < HOT_LINK_TRAFFIC_TYPE_OPTIONS[key].length
}
function isTrafficTypeUsedElsewhere(
  items: readonly HotLinkTrafficItem[],
  itemIndex: number,
  type: HotLinkTrafficType,
): boolean {
  return items.some((entry, idx) => idx !== itemIndex && entry.trafficType === type)
}
function addChainTraffic(key: 'forward' | 'reverse', index: number, chain: readonly string[]): void {
  if (props.disabled) return
  const direction = key === 'forward' ? 'FORWARD' : 'REVERSE'
  const items = hotChainTraffics(key, index, chain).map(item => ({ ...item }))
  const used = new Set(items.map(item => item.trafficType))
  const nextOption = HOT_LINK_TRAFFIC_TYPE_OPTIONS[key].find(option => !used.has(option.value))
  if (!nextOption) return
  items.push(defaultTrafficItem(nextOption.value, direction, chain))
  writeChainTraffics(key, index, items)
}
function removeChainTraffic(key: 'forward' | 'reverse', index: number, chain: readonly string[], itemIndex: number): void {
  if (props.disabled) return
  const items = hotChainTraffics(key, index, chain).map(item => ({ ...item }))
  if (items.length <= 1) return
  items.splice(itemIndex, 1)
  writeChainTraffics(key, index, items)
}
function updateChainTrafficType(
  key: 'forward' | 'reverse',
  index: number,
  chain: readonly string[],
  itemIndex: number,
  nextType: HotLinkTrafficType | undefined,
): void {
  if (props.disabled || !nextType) return
  const items = hotChainTraffics(key, index, chain).map(item => ({ ...item }))
  if (!items[itemIndex] || isTrafficTypeUsedElsewhere(items, itemIndex, nextType)) return
  items[itemIndex] = { ...items[itemIndex]!, trafficType: nextType }
  writeChainTraffics(key, index, items)
}
function updateChainTrafficField(
  key: 'forward' | 'reverse',
  index: number,
  chain: readonly string[],
  itemIndex: number,
  field: 'dataVolumeBits' | 'transFrequencyHz' | 'rateBps',
  value: number | null | undefined,
): void {
  if (props.disabled) return
  const direction = key === 'forward' ? 'FORWARD' : 'REVERSE'
  const items = hotChainTraffics(key, index, chain).map(item => ({ ...item }))
  const target = items[itemIndex]
  if (!target) return
  if (typeof value === 'number' && Number.isFinite(value)) {
    target[field] = value
  } else {
    const defaults = defaultTrafficItem(target.trafficType, direction, chain)
    target[field] = defaults[field]
  }
  writeChainTraffics(key, index, items)
}
/** 推导单条热链未显式填速率时的默认回退提示（bit/s）。 */
function hotChainRatePlaceholder(direction: Link['direction'], chain: readonly string[]): string {
  const rates = chain
    .map(id => linkById(id))
    .map(link => (direction === 'REVERSE' ? link?.reverseDataRate : link?.forwardDataRate))
    .filter((rate): rate is number => typeof rate === 'number' && Number.isFinite(rate) && rate > 0)
  return rates.length > 0 ? `沿用链路 ${Math.round(Math.min(...rates) * 1_000_000)}` : '默认 16000000'
}
/** 热链平台走向：首跳源平台，之后每跳的目标平台。 */
function chainPlatforms(chain: readonly string[]): string[] {
  const platforms: string[] = []
  chain.forEach((id, position) => {
    const link = linkById(id)
    if (link === undefined) return
    if (position === 0) platforms.push(link.sourcePlatformId)
    platforms.push(link.targetPlatformId)
  })
  return platforms
}
/** 首跳源平台名。 */
function chainStartName(chain: readonly string[]): string {
  const platforms = chainPlatforms(chain)
  return platforms.length > 0 ? scenarioPlatformLabel(props.platforms, platforms[0]!) : '未知平台'
}
/** 末跳目标平台名。 */
function chainEndName(chain: readonly string[]): string {
  const platforms = chainPlatforms(chain)
  return platforms.length > 1 ? scenarioPlatformLabel(props.platforms, platforms[platforms.length - 1]!) : ''
}
/** 单跳链路类型名；引用失效时明确提示。 */
function hopTypeName(id: string): string {
  const link = linkById(id)
  return link === undefined ? '链路缺失' : typeText(link.type)
}
/** 单跳目标平台名。 */
function hopTargetName(id: string): string {
  const link = linkById(id)
  return link === undefined ? '' : scenarioPlatformLabel(props.platforms, link.targetPlatformId)
}
/** 下一跳可选链路：从当前终点平台出发、已启用、同方向、尚未使用，从源头杜绝断链。 */
function nextHopOptions(direction: Link['direction'], chain: readonly string[]): { value: string; label: string }[] {
  const last = chain.length > 0 ? linkById(chain[chain.length - 1]!) : undefined
  return enabledHotLinks.value
    .filter(link => link.direction === direction && !chain.includes(link.id)
      && (last === undefined || link.sourcePlatformId === last.targetPlatformId))
    .map(link => ({ value: link.id, label: linkPathLabel(link) }))
}
const pendingHop = ref<Record<string, string | undefined>>({})
/** 刚新增的空热链只是占位。点完成时若仍没选链路，才显示错误并留下弹框。 */
const emptyHotLinkNotice = ref<Record<string, boolean>>({})
function appendChainWithDefaults(key: 'forward' | 'reverse', chain: string[]): void {
  const pKey = paramsKeyFor(key)
  const existing = hotLinks.value[key]
  const params: (HotLinkChainParams | null)[] = Array.from(
    { length: existing.length },
    (_, i) => (hotLinks.value[pKey]?.[i] ? { ...hotLinks.value[pKey]![i]! } : null),
  )
  params.push(defaultChainParams(key, chain))
  writeChains(key, [...existing, chain], params)
}
function addChain(key: 'forward' | 'reverse'): void {
  if (props.disabled) return
  appendChainWithDefaults(key, [])
}
function syncDefaultChainRates(
  entry: HotLinkChainParams | null | undefined,
  prevDefaultRate: number,
  nextDefaultRate: number,
): void {
  if (!entry) return
  if (entry.rateBps === prevDefaultRate) entry.rateBps = nextDefaultRate
  if (entry.traffics) {
    entry.traffics = entry.traffics.map(item => (
      item.rateBps === prevDefaultRate ? { ...item, rateBps: nextDefaultRate } : { ...item }
    ))
  }
}
function appendHop(key: 'forward' | 'reverse', index: number, linkId: string | undefined): void {
  pendingHop.value[`${key}-${index}`] = undefined
  if (props.disabled || linkId === undefined) return
  const direction: Link['direction'] = key === 'reverse' ? 'REVERSE' : 'FORWARD'
  const chains = hotLinks.value[key].map(chain => [...chain])
  const pKey = paramsKeyFor(key)
  const params: (HotLinkChainParams | null)[] = Array.from(
    { length: chains.length },
    (_, i) => (hotLinks.value[pKey]?.[i] ? { ...hotLinks.value[pKey]![i]! } : null),
  )
  const prevDefaultRate = defaultChainRateBps(direction, chains[index]!)
  chains[index]!.push(linkId)
  syncDefaultChainRates(params[index], prevDefaultRate, defaultChainRateBps(direction, chains[index]!))
  writeChains(key, chains, params)
}
/** 中间跳不能删；只从尾部删最后一跳，删到只剩一跳时整条移除。 */
function removeLastHop(key: 'forward' | 'reverse', index: number): void {
  if (props.disabled) return
  const direction: Link['direction'] = key === 'reverse' ? 'REVERSE' : 'FORWARD'
  const chains = hotLinks.value[key].map(chain => [...chain])
  const pKey = paramsKeyFor(key)
  const params = Array.from({ length: chains.length }, (_, i) => (hotLinks.value[pKey]?.[i] ? { ...hotLinks.value[pKey]![i]! } : null))
  const chain = chains[index]!
  if (chain.length <= 1) {
    chains.splice(index, 1)
    params.splice(index, 1)
  } else {
    const prevDefaultRate = defaultChainRateBps(direction, chain)
    chain.pop()
    syncDefaultChainRates(params[index], prevDefaultRate, defaultChainRateBps(direction, chain))
  }
  writeChains(key, chains, params)
}
function removeChain(key: 'forward' | 'reverse', index: number): void {
  if (props.disabled) return
  const chains = hotLinks.value[key].map(chain => [...chain])
  const pKey = paramsKeyFor(key)
  const params = Array.from({ length: chains.length }, (_, i) => (hotLinks.value[pKey]?.[i] ? { ...hotLinks.value[pKey]![i]! } : null))
  chains.splice(index, 1)
  params.splice(index, 1)
  writeChains(key, chains, params)
}
/** 用平台名和链路名给出结构/启用错误；无误时返回空串。 */
function chainError(key: 'forward' | 'reverse', chain: readonly string[]): string {
  const direction = key === 'forward' ? 'FORWARD' : 'REVERSE'
  const reason = hotLinkChainError(chain, props.links, direction, {
    link: id => { const link = linkById(id); return link === undefined ? id : linkPathLabel(link) },
    platform: id => scenarioPlatformLabel(props.platforms, id),
  })
  if (reason !== null) return reason
  for (const id of chain) {
    const link = linkById(id)
    if (link !== undefined && !enabledHotLinks.value.some(item => item.id === id)) {
      return `链路 ${linkPathLabel(link)} 已停用或未参与本次场景。`
    }
  }
  return ''
}
function hotChainMessages(key: 'forward' | 'reverse', index: number, chain: readonly string[]): string[] {
  const pKey = paramsKeyFor(key)
  const itemCount = Math.max(hotChainParams(key, index).traffics?.length ?? 0, HOT_LINK_TRAFFIC_TYPE_OPTIONS[key].length)
  const trafficItemMessages = Array.from({ length: itemCount }, (_, itemIndex) => [
    props.fieldMessage?.(`hotLinks.${pKey}[${index}].traffics[${itemIndex}].trafficType`) ?? '',
    props.fieldMessage?.(`hotLinks.${pKey}[${index}].traffics[${itemIndex}].dataVolumeBits`) ?? '',
    props.fieldMessage?.(`hotLinks.${pKey}[${index}].traffics[${itemIndex}].transFrequencyHz`) ?? '',
    props.fieldMessage?.(`hotLinks.${pKey}[${index}].traffics[${itemIndex}].rateBps`) ?? '',
    props.fieldMessage?.(`hotLinks.${pKey}[${index}].traffics[${itemIndex}]`) ?? '',
  ]).flat()
  const paramMessages = [
    props.fieldMessage?.(`hotLinks.${pKey}[${index}].traffics`) ?? '',
    ...trafficItemMessages,
    props.fieldMessage?.(`hotLinks.${pKey}[${index}].trafficTypes`) ?? '',
    props.fieldMessage?.(`hotLinks.${pKey}[${index}].dataVolumeBits`) ?? '',
    props.fieldMessage?.(`hotLinks.${pKey}[${index}].rateBps`) ?? '',
    props.fieldMessage?.(`hotLinks.${pKey}[${index}].rateMbps`) ?? '',
    props.fieldMessage?.(`hotLinks.${pKey}[${index}].transFrequencyHz`) ?? '',
    props.fieldMessage?.(`hotLinks.${pKey}[${index}]`) ?? '',
  ]
  if (chain.length === 0 && !emptyHotLinkNotice.value[`${key}-${index}`]) {
    return [...new Set(paramMessages.filter(Boolean))]
  }
  const messages = [
    props.fieldMessage?.(`hotLinks.${key}[${index}]`) ?? '',
    ...paramMessages,
    chainError(key, chain),
  ].filter(Boolean)
  return [...new Set(messages)]
}
function requestClose(): void {
  const notice: Record<string, boolean> = {}
  for (const group of hotDirections) {
    hotLinks.value[group.key].forEach((chain, index) => {
      if (chain.length === 0) notice[`${group.key}-${index}`] = true
    })
  }
  emptyHotLinkNotice.value = notice
  if (Object.keys(notice).length > 0) return
  emit('update:dialogVisible', false)
}
function onDialogVisible(open: boolean): void {
  if (open) emptyHotLinkNotice.value = {}
  if (open) emit('update:dialogVisible', true)
  else requestClose()
}
const quickStart = ref<Record<'forward' | 'reverse', string | undefined>>({ forward: undefined, reverse: undefined })
const quickEnd = ref<Record<'forward' | 'reverse', string | undefined>>({ forward: undefined, reverse: undefined })
const hotNotice = ref<Record<'forward' | 'reverse', string>>({ forward: '', reverse: '' })
function setQuickPlatform(which: 'start' | 'end', key: 'forward' | 'reverse', value: string | undefined): void {
  ;(which === 'start' ? quickStart : quickEnd).value[key] = value
}
/** 起点/终点候选：只列该方向有出链/入链的已启用平台。 */
function platformChoices(direction: Link['direction'], end: boolean): { value: string; label: string }[] {
  const ids = new Set(enabledHotLinks.value.filter(link => link.direction === direction).map(link => end ? link.targetPlatformId : link.sourcePlatformId))
  return [...ids].map(id => ({ value: id, label: scenarioPlatformLabel(props.platforms, id) }))
}
/** 按跳数查找连通路径，同层按链路编号遍历。 */
function findHotLinkPath(direction: Link['direction'], start: string, end: string): string[] | null {
  const links = enabledHotLinks.value.filter(link => link.direction === direction)
    .sort((left, right) => left.id.localeCompare(right.id))
  const queue = [start]
  const visited = new Set([start])
  const previous = new Map<string, { platform: string; linkId: string }>()
  while (queue.length > 0) {
    const current = queue.shift()!
    for (const link of links) {
      if (link.sourcePlatformId !== current || visited.has(link.targetPlatformId)) continue
      visited.add(link.targetPlatformId)
      previous.set(link.targetPlatformId, { platform: current, linkId: link.id })
      if (link.targetPlatformId === end) {
        const path: string[] = []
        let node = end
        while (node !== start) {
          const step = previous.get(node)!
          path.unshift(step.linkId)
          node = step.platform
        }
        return path
      }
      queue.push(link.targetPlatformId)
    }
  }
  return null
}
function generateByEndpoints(key: 'forward' | 'reverse'): void {
  if (props.disabled) return
  const direction = key === 'forward' ? 'FORWARD' : 'REVERSE'
  const start = quickStart.value[key]
  const end = quickEnd.value[key]
  if (start === undefined || end === undefined) { hotNotice.value[key] = '请选择起点平台和终点平台。'; return }
  if (start === end) { hotNotice.value[key] = '起点和终点不能相同。'; return }
  const path = findHotLinkPath(direction, start, end)
  if (path === null) {
    hotNotice.value[key] = `未找到从 ${scenarioPlatformLabel(props.platforms, start)} 到 ${scenarioPlatformLabel(props.platforms, end)} 的可用路径。`
    return
  }
  if (hotLinks.value[key].some(chain => chain.join('\u0000') === path.join('\u0000'))) { hotNotice.value[key] = '该路径已存在。'; return }
  hotNotice.value[key] = ''
  appendChainWithDefaults(key, path)
}
/** 由一条前向热链生成反方向返向热链；任一跳缺少对应返向链路则提示。 */
function generateReverse(index: number): void {
  if (props.disabled) return
  const forward = hotLinks.value.forward[index]
  if (forward === undefined) return
  const reversed: string[] = []
  for (let position = forward.length - 1; position >= 0; position -= 1) {
    const link = linkById(forward[position]!)
    if (link === undefined) { hotNotice.value.forward = `第 ${position + 1} 跳链路不存在。`; return }
    const candidates = enabledHotLinks.value
      .filter(item => item.direction === 'REVERSE' && item.sourcePlatformId === link.targetPlatformId && item.targetPlatformId === link.sourcePlatformId)
      .sort((left, right) => (left.type === link.type ? 0 : 1) - (right.type === link.type ? 0 : 1)
        || left.id.localeCompare(right.id))
    if (candidates.length === 0) {
      hotNotice.value.forward = `第 ${position + 1} 跳没有对应的返向链路：${scenarioPlatformLabel(props.platforms, link.targetPlatformId)} → ${scenarioPlatformLabel(props.platforms, link.sourcePlatformId)}。`
      return
    }
    reversed.push(candidates[0]!.id)
  }
  if (hotLinks.value.reverse.some(chain => chain.join('\u0000') === reversed.join('\u0000'))) { hotNotice.value.forward = '对应的返向热链已存在。'; return }
  hotNotice.value.forward = ''
  appendChainWithDefaults('reverse', reversed)
}

/** 链路显示名：类型 + 源→目标平台中文名，避免向操作人员暴露英文链路编号。 */
function linkPathLabel(link: Link): string {
  return `${typeText(link.type)}（${scenarioPlatformLabel(props.platforms, link.sourcePlatformId)} → ${scenarioPlatformLabel(props.platforms, link.targetPlatformId)}）`
}

const advancedFields = {
  strategy: [
    'switchCooldownS', 'switchStableChecks', 'switchConsistencyCheck',
    ...decisionFields.map(field => field.key),
    ...thresholdFields.map(field => `linkCalc.${field.key}`),
  ],
  trafficDistance: [
    'linkCalc.trafficDistance',
    ...TRAFFIC_DISTANCE_FIELDS.map(field => `linkCalc.trafficDistance.${field.key}`),
  ],
  hotLinks: ['hotLinks'],
} as const
type AdvancedSection = keyof typeof advancedFields
const advancedSections = Object.keys(advancedFields) as AdvancedSection[]
const expanded = ref<Partial<Record<AdvancedSection, boolean>>>({})

watch(() => props.dialogVisible
  ? advancedSections.filter(section => advancedFields[section].some(field => props.fieldMessage?.(field))) : null,
(invalid, previous) => {
  if (!invalid) expanded.value = {}
  else for (const section of invalid) if (!previous?.includes(section)) expanded.value[section] = true
}, { immediate: true })

function toggleSection(section: AdvancedSection, event: Event): void {
  if (!props.dialogVisible) return
  const open = (event.currentTarget as HTMLDetailsElement).open
  expanded.value[section] = open
}

/** 服务端指出的问题需要先挂载输入控件，再由页面定位。 */
function revealField(path: string): void {
  const section = advancedSections.find(section => advancedFields[section].some(field => (
    path === field || path.startsWith(`${field}.`) || path.startsWith(`${field}[`)
  )))
  if (section) expanded.value[section] = true
}
defineExpose({ revealField })
</script>

<template>
  <div data-testid="link-settings">
    <el-button :disabled="disabled" data-testid="open-link-settings" @click="emit('update:dialogVisible', true)">链路设置</el-button>
  </div>
  <el-dialog :model-value="dialogVisible" class="link-settings-dialog scenario-dialog" title="链路设置" width="min(1080px, calc(100vw - 2rem))" top="5vh"
    destroy-on-close append-to-body data-testid="link-settings-dialog" @update:model-value="onDialogVisible">
    <el-form label-position="top" :disabled="disabled" class="link-settings__fields">
      <!-- 左列：基础全局参数与选路稳定性策略；右列：最大传输距离与热链配置。 -->
      <div class="link-settings__column" data-testid="link-settings-left">
      <section class="link-settings__card" aria-labelledby="link-global-base-title">
        <h4 id="link-global-base-title" class="link-settings__card-title">基础与全局参数</h4>
        <div class="link-settings__base-grid">
          <el-form-item label="本场景选用卫星" :error="fieldMessage?.('enabledSatellites') ?? ''">
            <el-select :model-value="settings.enabledSatellites.TIANTONG ? 'TIANTONG' : undefined" clearable
              placeholder="请先在节点配置中配置天通卫星" aria-label="本场景选用卫星" data-testid="link-relay-satellite" style="width: 100%" @change="selectSatellite">
              <el-option v-for="satellite in satellites" :key="satellite.value" :value="satellite.value" :label="satellite.label"
                :disabled="!platforms.some(p => p.type === 'COMMUNICATION_SATELLITE' && p.satelliteType === satellite.value)" />
            </el-select>
          </el-form-item>
          <el-form-item label="信道编码" data-testid="channel-encoding-settings" :error="fieldMessage?.('linkCalc.channelEncodingScheme') ?? ''">
            <el-select :model-value="linkCalc.channelEncodingScheme" data-testid="link-calc-channelEncodingScheme" style="width: 100%"
              @update:model-value="updateLinkCalc({ channelEncodingScheme: $event })">
              <el-option v-for="option in CHANNEL_ENCODING_OPTIONS" :key="option.value" :value="option.value" :label="option.label" />
            </el-select>
          </el-form-item>
          <el-form-item label="链路计算周期（秒）" data-testid="link-calc-settings" :error="fieldMessage?.('linkCalc.updateIntervalS') ?? ''">
            <el-input-number :model-value="linkCalc.updateIntervalS" :disabled="disabled" controls-position="right" data-testid="link-calc-updateIntervalS"
              @update:model-value="updateLinkCalc({ updateIntervalS: $event ?? Number.NaN })" />
          </el-form-item>
        </div>
        <div v-if="fieldMessage?.('messageIntervalS') || fieldMessage?.('linkCalc.jammingRangeKm')" class="link-settings__rule-grid">
          <el-form-item v-if="fieldMessage?.('messageIntervalS')" label="历史业务周期（秒，待修正）" :error="fieldMessage?.('messageIntervalS') ?? ''">
            <el-input-number :model-value="settings.messageIntervalS" :disabled="disabled" controls-position="right" data-testid="link-message-interval"
              @update:model-value="value => { if (!disabled) emit('update:modelValue', { ...settings, messageIntervalS: value ?? Number.NaN }) }" />
          </el-form-item>
          <el-form-item v-if="fieldMessage?.('linkCalc.jammingRangeKm')" :label="`历史干扰圈半径（km，${JAMMING_RANGE_KM.min}～${JAMMING_RANGE_KM.max}，待修正）`" :error="fieldMessage?.('linkCalc.jammingRangeKm') ?? ''">
            <el-input-number :model-value="linkCalc.jammingRangeKm" :min="fieldMessage ? undefined : JAMMING_RANGE_KM.min" :max="fieldMessage ? undefined : JAMMING_RANGE_KM.max" controls-position="right"
              data-testid="link-calc-jammingRangeKm" @update:model-value="updateLinkCalc({ jammingRangeKm: $event ?? Number.NaN })" />
          </el-form-item>
        </div>
      </section>
      <details class="link-settings__disclosure scenario-advanced" data-testid="link-strategy-advanced" :open="expanded.strategy"
        @toggle="toggleSection('strategy', $event)">
        <summary>
          <span>链路质量门限与切换策略</span>
          <el-tag class="link-settings__summary-status" size="small" :type="customThresholdCount > 0 ? 'primary' : 'info'" effect="plain">
            {{ customThresholdCount > 0 ? `已自定义 ${customThresholdCount} 项门限` : '默认参数' }}
          </el-tag>
        </summary>
        <div v-if="expanded.strategy" class="link-settings__disclosure-body link-settings__strategy-body">
          <section class="link-settings__subgroup" aria-label="误码率（BER）判定门限">
            <div class="link-settings__subgroup-head">
              <span class="link-settings__subgroup-title">误码率（BER）判定门限</span>
              <small class="link-settings__hint">误码率（BER）越小通信质量越好；关闭开关时使用默认值（满足 紧急 ≥ 告警 ≥ 质量）</small>
            </div>
            <div class="link-settings__ber-scale" :class="{ 'is-invalid': !thresholdScale.ordered }" data-testid="link-calc-ber-scale">
              <template v-if="thresholdScale.ordered">
                <div class="link-settings__ber-band is-normal">
                  <span class="link-settings__ber-band-title">正常</span>
                  <span class="link-settings__ber-band-range">BER &lt; {{ thresholdScale.warning }}</span>
                  <small class="link-settings__ber-band-sub">质量基准 ≤ {{ thresholdScale.quality }}</small>
                </div>
                <div class="link-settings__ber-band is-warning">
                  <span class="link-settings__ber-band-title">劣化告警</span>
                  <span class="link-settings__ber-band-range">{{ thresholdScale.warning }} ≤ BER &lt; {{ thresholdScale.emergency }}</span>
                </div>
                <div class="link-settings__ber-band is-emergency">
                  <span class="link-settings__ber-band-title">中断失效</span>
                  <span class="link-settings__ber-band-range">BER ≥ {{ thresholdScale.emergency }}</span>
                </div>
              </template>
              <p v-else class="link-settings__ber-scale-warn">当前门限顺序异常，请调整为 紧急 ≥ 告警 ≥ 质量。</p>
            </div>
            <div class="link-settings__failure-list">
              <el-form-item v-for="field in thresholdRows" :key="field.key" class="link-settings__failure-item"
                :class="{ 'is-enabled': isThresholdEnabled(field.key) }" :error="field.error" :show-message="false">
                <div class="link-settings__failure-row">
                  <div class="link-settings__failure-head">
                    <div class="link-settings__failure-title">
                      <span class="link-settings__failure-label">{{ field.label }}</span>
                      <span v-if="!isThresholdEnabled(field.key)" class="link-settings__failure-badge"
                        :data-testid="`link-calc-default-${field.key}`">
                        默认 {{ thresholdDisplay(LINK_CALC_DEFAULTS[field.key]) }}（{{ thresholdSci(LINK_CALC_DEFAULTS[field.key]) }}）
                      </span>
                    </div>
                    <el-switch :model-value="isThresholdEnabled(field.key)" :disabled="disabled" :data-testid="`link-calc-enable-${field.key}`"
                      @update:model-value="toggleThreshold(field.key, $event)" />
                  </div>
                  <template v-if="isThresholdEnabled(field.key)">
                    <el-input :model-value="thresholdDisplay(linkCalc[field.key])"
                      :model-modifiers="{ lazy: true }" inputmode="decimal"
                      :placeholder="`如 ${thresholdSci(LINK_CALC_DEFAULTS[field.key])} 或 ${thresholdDisplay(LINK_CALC_DEFAULTS[field.key])}`"
                      :disabled="disabled"
                      :aria-describedby="`link-calc-hint-${field.key}`"
                      :data-testid="`link-calc-${field.key}`" @update:model-value="setThreshold(field.key, $event)" />
                    <div class="link-settings__preset-bar" :data-testid="`link-calc-presets-${field.key}`" role="group"
                      :aria-label="`${field.label}常用档位`">
                      <span class="link-settings__preset-caption">常用档位</span>
                      <button v-for="preset in field.presets" :key="preset" type="button"
                        class="link-settings__preset-chip"
                        :class="{ 'is-active': isPresetActive(field.key, preset) }"
                        :disabled="disabled || !isPresetWithinBounds(field.key, preset)"
                        :data-testid="`link-calc-preset-${field.key}-${thresholdSci(preset)}`"
                        @click="selectThresholdPreset(field.key, preset)">
                        {{ thresholdSci(preset) }}
                      </button>
                    </div>
                  </template>
                  <small :id="`link-calc-hint-${field.key}`" class="link-settings__hint"
                    :class="{ 'link-settings__hint--error': field.error }" aria-live="polite">
                    <template v-if="field.error">{{ field.error }}</template>
                    <template v-else>
                      <span :id="`link-calc-range-${field.key}`">{{ thresholdRangeText[field.key] }}</span>
                      {{ ` · ${field.hint}` }}
                    </template>
                  </small>
                </div>
              </el-form-item>
            </div>
          </section>

          <section class="link-settings__subgroup" aria-label="切换防抖与稳定性">
            <div class="link-settings__subgroup-title">切换防抖与稳定性</div>
            <div class="link-settings__rule-grid">
              <el-form-item label="防乒乓滞回时间（秒）" :error="fieldMessage?.('switchCooldownS') ?? ''">
                <el-input-number :model-value="settings.switchCooldownS" :min="fieldMessage ? undefined : 0" :step="1" controls-position="right"
                  data-testid="link-switch-cooldown" @update:model-value="setCooldown" />
              </el-form-item>
              <el-form-item label="连续稳定检查次数" :error="fieldMessage?.('switchStableChecks') ?? ''">
                <el-input-number :model-value="settings.switchStableChecks ?? LINK_DECISION_DEFAULTS.switchStableChecks" :min="fieldMessage ? undefined : 1" :max="fieldMessage ? undefined : 100" :step="1" step-strictly controls-position="right"
                  :disabled="disabled" data-testid="link-switch-stable-checks" @update:model-value="setStableChecks" />
              </el-form-item>
              <el-form-item :label="cooldownFramesField.label" :error="fieldMessage?.(cooldownFramesField.key) ?? ''">
                <el-input-number :model-value="settings[cooldownFramesField.key] ?? LINK_DECISION_DEFAULTS[cooldownFramesField.key]"
                  :min="fieldMessage ? undefined : cooldownFramesField.min" :step="cooldownFramesField.step"
                  :disabled="disabled" controls-position="right" :data-testid="`link-decision-${cooldownFramesField.key}`"
                  @update:model-value="setDecisionField(cooldownFramesField.key, $event)" />
              </el-form-item>
              <el-form-item label="选路一致性校验" :error="fieldMessage?.('switchConsistencyCheck') ?? ''">
                <div class="link-settings__switch-box">
                  <el-switch :model-value="settings.switchConsistencyCheck ?? true" :disabled="disabled" data-testid="link-switch-consistency"
                    @update:model-value="setConsistency" />
                  <span class="link-settings__switch-text">{{ (settings.switchConsistencyCheck ?? true) ? '已启用' : '已关闭' }}</span>
                </div>
              </el-form-item>
            </div>
          </section>

          <section class="link-settings__subgroup" data-testid="quality-decision-settings" aria-label="质量选路与切换门限">
            <div class="link-settings__subgroup-title">质量选路与切换门限</div>
            <div class="link-settings__rule-grid">
              <el-form-item v-for="field in qualityThresholdFields" :key="field.key" :label="field.label" :error="fieldMessage?.(field.key) ?? ''">
                <el-input-number :model-value="settings[field.key] ?? LINK_DECISION_DEFAULTS[field.key]"
                  :min="fieldMessage ? undefined : 'min' in field ? field.min : undefined"
                  :max="fieldMessage ? undefined : 'max' in field ? field.max : undefined" :step="field.step"
                  :disabled="disabled" controls-position="right" :data-testid="`link-decision-${field.key}`"
                  @update:model-value="setDecisionField(field.key, $event)" />
              </el-form-item>
            </div>
          </section>
        </div>
      </details>
      </div>
      <div class="link-settings__column" data-testid="link-settings-right">
      <details class="link-settings__disclosure scenario-advanced" data-testid="traffic-distance-settings" :open="expanded.trafficDistance"
        @toggle="toggleSection('trafficDistance', $event)">
        <summary>
          <span>链路最大传输距离</span>
          <el-tag class="link-settings__summary-status" size="small" :type="customTrafficDistanceCount > 0 ? 'primary' : 'info'" effect="plain" data-testid="traffic-distance-state">
            {{ customTrafficDistanceCount > 0 ? `已自定义 ${customTrafficDistanceCount} 项` : '默认距离' }}
          </el-tag>
        </summary>
        <div v-if="expanded.trafficDistance" class="link-settings__disclosure-body link-settings__strategy-body">
          <section class="link-settings__subgroup" aria-label="C/L 波段数传最大传输距离">
            <div class="link-settings__subgroup-head">
              <span class="link-settings__subgroup-title">C/L 波段数传（km）</span>
              <el-button v-if="customTrafficDistanceCount > 0" size="small" link :disabled="disabled"
                data-testid="traffic-distance-reset" @click="resetTrafficDistance">恢复默认</el-button>
            </div>
            <div class="link-settings__rule-grid">
              <el-form-item v-for="field in clTrafficDistanceFields" :key="field.key" :label="field.label"
                :error="fieldMessage?.(`linkCalc.trafficDistance.${field.key}`) ?? ''">
                <el-input-number :model-value="trafficDistance[field.key]" :min="fieldMessage ? undefined : 0.1" :step="10"
                  :disabled="disabled" controls-position="right" :data-testid="`link-calc-trafficDistance-${field.key}`"
                  @update:model-value="setTrafficDistance(field.key, $event)" />
              </el-form-item>
            </div>
          </section>
          <section class="link-settings__subgroup" aria-label="微波与激光最大传输距离">
            <div class="link-settings__subgroup-title">微波与激光（km）</div>
            <div class="link-settings__rule-grid">
              <el-form-item v-for="field in directTrafficDistanceFields" :key="field.key" :label="field.label"
                :error="fieldMessage?.(`linkCalc.trafficDistance.${field.key}`) ?? ''">
                <el-input-number :model-value="trafficDistance[field.key]" :min="fieldMessage ? undefined : 0.1" :step="10"
                  :disabled="disabled" controls-position="right" :data-testid="`link-calc-trafficDistance-${field.key}`"
                  @update:model-value="setTrafficDistance(field.key, $event)" />
              </el-form-item>
            </div>
          </section>
        </div>
      </details>
      <details class="link-settings__disclosure scenario-advanced" data-testid="hot-link-settings" :open="expanded.hotLinks"
        @toggle="toggleSection('hotLinks', $event)">
        <summary>
          <span>热链配置</span>
          <el-tag class="link-settings__summary-status" size="small" :type="hotLinkCount > 0 ? 'primary' : 'info'" effect="plain" data-testid="hot-link-state">
            {{ hotLinkCount > 0 ? `已配置 ${hotLinkCount} 条` : '未配置' }}
          </el-tag>
        </summary>
        <div v-if="expanded.hotLinks" class="link-settings__disclosure-body link-settings__hot-body">
        <p class="link-settings__empty">每张卡片对应一条独立热链（按起止平台区分）；上方拼接链路路径，下方配置该热链的业务参数。</p>
        <p v-if="fieldMessage?.('hotLinks')" class="link-settings__error" data-testid="hot-link-root-error">{{ fieldMessage('hotLinks') }}</p>
        <section
          v-for="group in hotDirections"
          :key="group.key"
          class="link-settings__hot-group"
          :class="`link-settings__hot-group--${group.key}`"
          :data-testid="`hot-link-${group.key}`"
        >
          <header class="link-settings__hot-group-head">
            <div class="link-settings__hot-group-title">
              <span class="link-settings__hot-dot" aria-hidden="true" />
              <span>{{ group.label }}</span>
              <el-tag size="small" :type="group.key === 'forward' ? 'primary' : 'success'" effect="plain">
                {{ hotLinks[group.key].length }} 条
              </el-tag>
            </div>
            <el-button size="small" plain :disabled="disabled" :data-testid="`hot-link-${group.key}-add`" @click="addChain(group.key)">新增热链</el-button>
          </header>

          <div class="link-settings__hot-quick">
            <el-select :model-value="quickStart[group.key]" size="small" placeholder="起点平台" class="link-settings__hot-quick-select"
              :data-testid="`hot-link-${group.key}-quick-start`" @update:model-value="setQuickPlatform('start', group.key, $event)">
              <el-option v-for="option in platformChoices(group.direction, false)" :key="option.value" :value="option.value" :label="option.label" />
            </el-select>
            <span class="link-settings__hot-arrow" aria-hidden="true">→</span>
            <el-select :model-value="quickEnd[group.key]" size="small" placeholder="终点平台" class="link-settings__hot-quick-select"
              :data-testid="`hot-link-${group.key}-quick-end`" @update:model-value="setQuickPlatform('end', group.key, $event)">
              <el-option v-for="option in platformChoices(group.direction, true)" :key="option.value" :value="option.value" :label="option.label" />
            </el-select>
            <el-button size="small" type="primary" plain :disabled="disabled || platformChoices(group.direction, false).length === 0"
              :data-testid="`hot-link-${group.key}-quick-generate`" @click="generateByEndpoints(group.key)">按起终点生成</el-button>
          </div>

          <p v-if="hotNotice[group.key]" class="link-settings__error">{{ hotNotice[group.key] }}</p>
          <p v-if="hotLinks[group.key].length === 0 && platformChoices(group.direction, false).length === 0" class="link-settings__hot-placeholder">没有同方向的已启用链路。</p>
          <p v-else-if="hotLinks[group.key].length === 0" class="link-settings__hot-placeholder">尚未配置，可点右上角“新增热链”或按起终点生成。</p>

          <div v-if="hotLinks[group.key].length > 0" class="link-settings__hot-list">
            <article
              v-for="(chain, index) in hotLinks[group.key]"
              :key="`${group.key}-${index}`"
              class="link-settings__rule link-settings__hot-card"
              :class="`link-settings__hot-card--${group.key}`"
              :data-testid="`hot-link-${group.key}-${index}`"
            >
              <header class="link-settings__hot-card-head">
                <div class="link-settings__hot-card-identity">
                  <span class="link-settings__hot-index">{{ String(index + 1).padStart(2, '0') }}</span>
                  <div class="link-settings__hot-card-titles">
                    <strong class="link-settings__hot-route-title" :title="chain.length > 0 ? `${chainStartName(chain)} → ${chainEndName(chain)}` : '尚未选择链路'">
                      {{ chain.length > 0 ? `${chainStartName(chain)} → ${chainEndName(chain)}` : '尚未选择链路' }}
                    </strong>
                    <span class="link-settings__hot-meta">
                      {{ chain.length > 0 ? `第 ${index + 1} 条 · ${chain.length} 跳` : `第 ${index + 1} 条 · 待选第一跳` }}
                    </span>
                  </div>
                </div>
                <div class="link-settings__row-actions">
                  <el-button v-if="group.key === 'forward'" link type="primary" :disabled="disabled || chain.length === 0"
                    :data-testid="`hot-link-${group.key}-${index}-reverse`" @click="generateReverse(index)">生成返向</el-button>
                  <el-button link type="danger" :disabled="disabled" :data-testid="`hot-link-${group.key}-${index}-remove`" @click="removeChain(group.key, index)">删除</el-button>
                </div>
              </header>

              <div class="link-settings__hot-card-body">
                <div class="link-settings__hot-path-zone">
                  <div class="link-settings__hot-zone-label">路径跳点</div>
                  <div v-if="chain.length > 0" class="link-settings__hot-hops">
                    <span class="link-settings__hot-node">{{ chainStartName(chain) }}</span>
                    <template v-for="(id, hopIndex) in chain" :key="`${id}-${hopIndex}`">
                      <span class="link-settings__hot-arrow" aria-hidden="true">→</span>
                      <span class="link-settings__hot-link">{{ hopTypeName(id) }}</span>
                      <span class="link-settings__hot-arrow" aria-hidden="true">→</span>
                      <span class="link-settings__hot-node">{{ hopTargetName(id) }}</span>
                    </template>
                  </div>
                  <div class="link-settings__hot-next">
                    <el-select :model-value="pendingHop[`${group.key}-${index}`]" size="small" filterable
                      :placeholder="chain.length === 0 ? '选择第一跳链路' : nextHopOptions(group.direction, chain).length === 0 ? '已到路径末端' : '添加下一跳链路'"
                      :disabled="disabled || nextHopOptions(group.direction, chain).length === 0"
                      :data-testid="`hot-link-${group.key}-${index}-next`" @update:model-value="appendHop(group.key, index, $event)">
                      <el-option v-for="option in nextHopOptions(group.direction, chain)" :key="option.value" :value="option.value" :label="option.label" />
                    </el-select>
                    <el-button v-if="chain.length > 0" link type="danger" :disabled="disabled"
                      :data-testid="`hot-link-${group.key}-${index}-remove-last`" @click="removeLastHop(group.key, index)">删除最后一跳</el-button>
                  </div>
                </div>

                <div class="link-settings__hot-params-zone">
                  <div class="link-settings__hot-zone-head">
                    <span class="link-settings__hot-zone-label">业务参数（{{ hotChainTraffics(group.key, index, chain).length }} 项）</span>
                    <el-button
                      v-if="canAddChainTraffic(group.key, index, chain)"
                      link
                      type="primary"
                      size="small"
                      :disabled="disabled"
                      :data-testid="`hot-link-${group.key}-${index}-add-traffic`"
                      @click="addChainTraffic(group.key, index, chain)"
                    >+ 添加业务</el-button>
                  </div>
                  <div class="link-settings__hot-traffic-list">
                    <div
                      v-for="(item, itemIndex) in hotChainTraffics(group.key, index, chain)"
                      :key="`${item.trafficType}-${itemIndex}`"
                      class="link-settings__hot-traffic-item"
                      :data-testid="`hot-link-${group.key}-${index}-traffic-${itemIndex}`"
                    >
                      <div class="link-settings__hot-traffic-head">
                        <label class="link-settings__hot-param link-settings__hot-param--type">
                          <span>业务类型</span>
                          <el-select
                            :model-value="item.trafficType"
                            size="small"
                            :disabled="disabled"
                            :data-testid="`hot-link-${group.key}-${index}-traffic-${itemIndex}-type`"
                            @update:model-value="updateChainTrafficType(group.key, index, chain, itemIndex, $event)"
                          >
                            <el-option
                              v-for="option in HOT_LINK_TRAFFIC_TYPE_OPTIONS[group.key]"
                              :key="option.value"
                              :value="option.value"
                              :label="option.label"
                              :disabled="isTrafficTypeUsedElsewhere(hotChainTraffics(group.key, index, chain), itemIndex, option.value)"
                            />
                          </el-select>
                        </label>
                        <el-button
                          v-if="hotChainTraffics(group.key, index, chain).length > 1"
                          link
                          type="danger"
                          size="small"
                          class="link-settings__hot-traffic-remove"
                          :disabled="disabled"
                          :data-testid="`hot-link-${group.key}-${index}-traffic-${itemIndex}-remove`"
                          @click="removeChainTraffic(group.key, index, chain, itemIndex)"
                        >删除</el-button>
                      </div>
                      <div class="link-settings__hot-traffic-metrics">
                        <label class="link-settings__hot-param">
                          <span>数据量（bit）</span>
                          <el-input-number
                            :model-value="item.dataVolumeBits"
                            size="small"
                            :min="1"
                            :step="256"
                            :disabled="disabled"
                            controls-position="right"
                            :data-testid="`hot-link-${group.key}-${index}-traffic-${itemIndex}-data-volume`"
                            @update:model-value="updateChainTrafficField(group.key, index, chain, itemIndex, 'dataVolumeBits', $event)"
                          />
                        </label>
                        <label class="link-settings__hot-param">
                          <span>传输频次（次/秒）</span>
                          <el-input-number
                            :model-value="item.transFrequencyHz"
                            size="small"
                            :min="0.1"
                            :step="1"
                            :disabled="disabled"
                            controls-position="right"
                            :data-testid="`hot-link-${group.key}-${index}-traffic-${itemIndex}-freq`"
                            @update:model-value="updateChainTrafficField(group.key, index, chain, itemIndex, 'transFrequencyHz', $event)"
                          />
                        </label>
                        <label class="link-settings__hot-param">
                          <span>{{ group.key === 'forward' ? '前向速率（bit/s）' : '返向速率（bit/s）' }}</span>
                          <el-input-number
                            :model-value="item.rateBps"
                            size="small"
                            :min="1"
                            :step="1000"
                            :disabled="disabled"
                            :placeholder="hotChainRatePlaceholder(group.direction, chain)"
                            controls-position="right"
                            :data-testid="`hot-link-${group.key}-${index}-traffic-${itemIndex}-rate`"
                            @update:model-value="updateChainTrafficField(group.key, index, chain, itemIndex, 'rateBps', $event)"
                          />
                        </label>
                      </div>
                    </div>
                  </div>
                </div>

                <p v-for="message in hotChainMessages(group.key, index, chain)" :key="message" class="link-settings__error">{{ message }}</p>
              </div>
            </article>
          </div>
        </section>
        </div>
      </details>
      </div>
    </el-form>
    <template #footer>
      <el-button type="primary" data-testid="close-link-settings" @click="requestClose">完成</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
/* 弹框高度不超过视口，标题与底部按钮固定，左右分栏独立滚动。 */
.link-settings__fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; gap: 0.9rem 1.15rem; }
.link-settings__column { display: grid; align-content: start; gap: 0.8rem; min-width: 0; }
.link-settings__card {
  min-width: 0;
  padding: 0.8rem 0.95rem 0.25rem;
  border: 1px solid var(--console-border);
  border-radius: 8px;
  background: rgb(8 25 40 / 48%);
}
.link-settings__card-title {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  margin: 0 0 0.6rem;
  color: var(--console-cyan);
  font-size: 0.8125rem;
  font-weight: 600;
  letter-spacing: 0.04em;
}
.link-settings__card-title::after {
  flex: 1;
  border-top: 1px solid rgb(52 104 134 / 55%);
  content: '';
}
.link-settings__base-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0 0.75rem;
}
.link-settings__card :deep(.el-form-item) { margin-bottom: 0.85rem; }
.link-settings__card :deep(.el-form-item__label) { margin-bottom: 0.25rem; color: var(--console-text-muted); font-size: 12px; line-height: 1.25rem; }
.link-settings__hint { display: block; width: 100%; margin-top: 4px; color: var(--console-text-muted); font-size: 12px; line-height: 1.4; }
.link-settings__hint--error { color: var(--el-color-danger); }
.link-settings__heading { display: flex; align-items: baseline; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 0.45rem; color: var(--console-text); font-size: 13px; font-weight: 600; }
.link-settings__fields :deep(.el-input-number) { width: 100%; }
.link-settings__rules { display: grid; gap: 0.75rem; min-width: 0; }
.link-settings__disclosure { margin: 0; padding: 0; border-radius: 8px; background: rgb(8 25 40 / 48%); }
.link-settings__disclosure > summary {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-height: 44px;
  padding: 0.65rem 0.9rem;
  border-radius: inherit;
  list-style: none;
}
.link-settings__disclosure > summary::-webkit-details-marker { display: none; }
.link-settings__disclosure > summary:hover, .link-settings__disclosure[open] > summary { background: var(--console-surface-raised); }
.link-settings__disclosure > summary:focus-visible { outline-offset: -2px; }
.link-settings__disclosure > summary::after {
  content: '';
  flex: 0 0 0.45rem;
  height: 0.45rem;
  border-right: 2px solid var(--console-text-muted);
  border-bottom: 2px solid var(--console-text-muted);
  transform: rotate(-45deg);
  transition: transform 0.15s ease;
}
.link-settings__disclosure[open] > summary { margin: 0; padding-bottom: 0.65rem; border-bottom: 0; border-radius: 8px 8px 0 0; }
.link-settings__disclosure[open] > summary::after { transform: rotate(45deg); }
.link-settings__summary-status { margin-inline-start: auto; flex-shrink: 0; }
.link-settings__disclosure-body { display: grid; gap: 0.75rem; padding: 0.85rem 0.9rem; border-top: 1px solid var(--console-border); }
.link-settings__strategy-body { gap: 0.9rem; }
.link-settings__subgroup { display: grid; gap: 0.55rem; min-width: 0; }
.link-settings__subgroup + .link-settings__subgroup { padding-top: 0.75rem; border-top: 1px dashed rgb(52 104 134 / 55%); }
.link-settings__subgroup-head { display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: 0.35rem 0.75rem; }
.link-settings__subgroup-head .link-settings__hint { width: auto; margin-top: 0; }
.link-settings__subgroup-title { color: var(--console-text); font-size: 13px; font-weight: 600; line-height: 1.4; }
.link-settings__strategy-body :deep(.el-form-item) { margin-bottom: 0.75rem; }
.link-settings__strategy-body :deep(.el-form-item__label) { line-height: 1.35; margin-bottom: 0.25rem; font-size: 12px; color: var(--console-text-muted); }
.link-settings__switch-box { display: flex; align-items: center; gap: 0.5rem; min-height: 32px; padding: 0 0.65rem; border: 1px solid var(--console-border); border-radius: 4px; background: var(--console-bg-elevated); width: 100%; box-sizing: border-box; }
.link-settings__switch-text { color: var(--console-text-muted); font-size: 12px; }
.link-settings__ber-scale {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.4rem;
}
.link-settings__ber-scale.is-invalid {
  grid-template-columns: 1fr;
}
.link-settings__ber-band {
  display: grid;
  align-content: start;
  gap: 0.12rem;
  padding: 0.42rem 0.55rem;
  border-radius: 6px;
  border: 1px solid var(--console-border);
  border-top-width: 2px;
  background: rgb(6 20 34 / 62%);
}
.link-settings__ber-band.is-normal { border-top-color: var(--el-color-success); }
.link-settings__ber-band.is-warning { border-top-color: var(--el-color-warning); }
.link-settings__ber-band.is-emergency { border-top-color: var(--el-color-danger); }
.link-settings__ber-band-title { font-size: 12px; font-weight: 600; line-height: 1.3; }
.link-settings__ber-band.is-normal .link-settings__ber-band-title { color: var(--el-color-success); }
.link-settings__ber-band.is-warning .link-settings__ber-band-title { color: var(--el-color-warning); }
.link-settings__ber-band.is-emergency .link-settings__ber-band-title { color: var(--el-color-danger); }
.link-settings__ber-band-range { color: var(--console-text); font-size: 11px; line-height: 1.35; font-variant-numeric: tabular-nums; }
.link-settings__ber-band-sub { color: var(--console-text-muted); font-size: 11px; line-height: 1.3; font-variant-numeric: tabular-nums; }
.link-settings__ber-scale-warn {
  margin: 0;
  padding: 0.45rem 0.65rem;
  border: 1px solid color-mix(in srgb, var(--el-color-danger) 45%, var(--console-border));
  border-radius: 6px;
  background: color-mix(in srgb, var(--el-color-danger) 10%, transparent);
  color: var(--el-color-danger);
  font-size: 12px;
  line-height: 1.4;
}
.link-settings__failure-list { display: grid; gap: 0.5rem; }
.link-settings__failure-item { margin-bottom: 0 !important; }
.link-settings__failure-item :deep(.el-form-item__content) { display: block; line-height: normal; }
.link-settings__failure-row { display: grid; gap: 0.45rem; width: 100%; padding: 0.55rem 0.75rem; border: 1px solid var(--console-border); border-radius: 6px; background: rgb(6 20 34 / 62%); box-sizing: border-box; }
.link-settings__failure-item.is-enabled .link-settings__failure-row { border-color: color-mix(in srgb, var(--console-cyan) 45%, var(--console-border)); }
.link-settings__failure-head { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; min-height: 24px; }
.link-settings__failure-title { display: flex; align-items: center; flex-wrap: wrap; gap: 0.45rem; min-width: 0; }
.link-settings__failure-label { color: var(--console-text); font-size: 12px; font-weight: 600; line-height: 1.4; }
.link-settings__failure-badge {
  display: inline-flex;
  align-items: center;
  padding: 0.08rem 0.45rem;
  border: 1px solid color-mix(in srgb, var(--console-cyan) 35%, var(--console-border));
  border-radius: 999px;
  background: color-mix(in srgb, var(--console-cyan) 12%, transparent);
  color: var(--console-cyan);
  font-size: 11px;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}
.link-settings__preset-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem;
}
.link-settings__preset-caption { color: var(--console-text-muted); font-size: 11px; margin-right: 0.1rem; }
.link-settings__preset-chip {
  padding: 0.14rem 0.5rem;
  border: 1px solid var(--console-border);
  border-radius: 4px;
  background: var(--console-bg-elevated);
  color: var(--console-text);
  font-size: 11px;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
}
.link-settings__preset-chip:hover:not(:disabled) {
  border-color: var(--console-cyan);
  color: var(--console-cyan);
}
.link-settings__preset-chip.is-active {
  border-color: var(--console-cyan);
  background: color-mix(in srgb, var(--console-cyan) 18%, transparent);
  color: var(--console-cyan);
  font-weight: 600;
}
.link-settings__preset-chip:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.link-settings__reset-hot-links { justify-self: end; }
.link-settings__empty { margin: 0; color: var(--console-text-muted); font-size: 12px; line-height: 1.5; }
.link-settings__error { margin: 0; color: var(--el-color-danger); font-size: 12px; line-height: 1.45; }
.link-settings__hot-body { display: grid; gap: 0.9rem; }
.link-settings__hot-group {
  display: grid;
  gap: 0.75rem;
  min-width: 0;
  padding: 0.8rem 0.85rem;
  border: 1px solid rgb(52 104 134 / 42%);
  border-radius: 10px;
  background: rgb(4 14 24 / 65%);
}
.link-settings__hot-group--forward { border-top: 2px solid var(--console-cyan); }
.link-settings__hot-group--reverse { border-top: 2px solid var(--el-color-success, #42d392); }
.link-settings__hot-group-head { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; }
.link-settings__hot-group-title { display: inline-flex; align-items: center; gap: 0.45rem; color: var(--console-text); font-size: 13px; font-weight: 600; }
.link-settings__hot-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--console-cyan); }
.link-settings__hot-group--reverse .link-settings__hot-dot { background: var(--el-color-success, #42d392); }
.link-settings__hot-quick {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.4rem;
  padding: 0.5rem 0.6rem;
  border: 1px dashed rgb(70 132 168 / 55%);
  border-radius: 7px;
  background: rgb(8 26 42 / 55%);
}
.link-settings__hot-quick-select { width: 100%; min-width: 0; }
.link-settings__hot-placeholder {
  margin: 0;
  padding: 0.6rem 0.75rem;
  border-radius: 6px;
  background: rgb(6 20 34 / 45%);
  color: var(--console-text-muted);
  font-size: 12px;
  text-align: center;
}
.link-settings__hot-list { display: grid; gap: 0.9rem; min-width: 0; }
.link-settings__hot-group .link-settings__rule small { display: block; margin: 0.25rem 0; }
.link-settings__rule { min-width: 0; padding: 0.6rem 0.75rem 0.45rem; border: 1px solid var(--console-border); border-radius: 6px; background: rgb(6 20 34 / 62%); }
.link-settings__hot-card {
  display: grid;
  gap: 0;
  padding: 0;
  overflow: hidden;
  border: 1px solid rgb(82 150 194 / 62%);
  border-left: 3px solid var(--console-cyan);
  border-radius: 8px;
  background: rgb(10 30 48 / 88%);
  box-shadow: 0 4px 12px rgb(0 0 0 / 28%);
}
.link-settings__hot-card--reverse {
  border-color: rgb(66 176 132 / 52%);
  border-left-color: var(--el-color-success, #42d392);
}
.link-settings__hot-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem;
  padding: 0.55rem 0.75rem;
  border-bottom: 1px solid rgb(72 132 170 / 40%);
  background: linear-gradient(90deg, rgb(18 52 80 / 82%), rgb(12 36 58 / 65%));
}
.link-settings__hot-card--reverse .link-settings__hot-card-head {
  border-bottom-color: rgb(66 176 132 / 32%);
  background: linear-gradient(90deg, rgb(15 58 48 / 72%), rgb(11 38 42 / 58%));
}
.link-settings__hot-card-identity {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  min-width: 0;
  flex: 1;
}
.link-settings__hot-index {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  height: 22px;
  padding: 0 5px;
  border-radius: 5px;
  background: color-mix(in srgb, var(--console-cyan) 22%, transparent);
  border: 1px solid color-mix(in srgb, var(--console-cyan) 50%, transparent);
  color: var(--console-cyan);
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}
.link-settings__hot-card--reverse .link-settings__hot-index {
  background: color-mix(in srgb, var(--el-color-success, #42d392) 20%, transparent);
  border-color: color-mix(in srgb, var(--el-color-success, #42d392) 48%, transparent);
  color: var(--el-color-success, #42d392);
}
.link-settings__hot-card-titles {
  display: grid;
  gap: 0.1rem;
  min-width: 0;
}
.link-settings__hot-route-title {
  color: var(--console-text);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.link-settings__hot-meta {
  color: var(--console-text-muted);
  font-size: 11px;
  line-height: 1.25;
}
.link-settings__hot-card-body {
  display: grid;
  gap: 0.65rem;
  padding: 0.65rem 0.75rem 0.75rem;
}
.link-settings__hot-zone-label {
  color: var(--console-text-muted);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.03em;
}
.link-settings__rule-head { display: flex; align-items: center; gap: 0.65rem; margin-bottom: 0; }
.link-settings__row-actions { display: inline-flex; align-items: center; gap: 0.25rem; margin-left: auto; flex-shrink: 0; }
.link-settings__rule-head strong { flex: 1; min-width: 0; font-size: 12.5px; font-weight: 600; line-height: 1.4; }
.link-settings__hot-path-zone {
  display: grid;
  gap: 0.45rem;
  padding: 0.5rem 0.6rem;
  border: 1px solid rgb(56 108 142 / 35%);
  border-radius: 6px;
  background: rgb(6 20 34 / 65%);
}
.link-settings__hot-hops { display: flex; flex-wrap: wrap; align-items: center; gap: 0.3rem; }
.link-settings__hot-node { padding: 2px 7px; border: 1px solid rgb(100 148 178 / 45%); border-radius: 4px; background: rgb(10 30 48 / 92%); color: var(--console-text); font-size: 11.5px; line-height: 1.45; }
.link-settings__hot-link { padding: 2px 7px; border-radius: 999px; background: color-mix(in srgb, var(--console-cyan) 18%, transparent); color: var(--console-cyan); font-size: 11.5px; font-weight: 500; line-height: 1.45; }
.link-settings__hot-card--reverse .link-settings__hot-link {
  background: color-mix(in srgb, var(--el-color-success, #42d392) 18%, transparent);
  color: var(--el-color-success, #42d392);
}
.link-settings__hot-arrow { color: var(--console-text-muted); font-size: 11.5px; }
.link-settings__hot-next { display: flex; align-items: center; gap: 0.5rem; }
.link-settings__hot-next :deep(.el-select) { flex: 1; min-width: 0; }
.link-settings__hot-params-zone {
  display: grid;
  gap: 0.45rem;
  padding: 0.5rem 0.6rem;
  border: 1px solid rgb(56 108 142 / 35%);
  border-radius: 6px;
  background: rgb(6 20 34 / 52%);
}
.link-settings__hot-zone-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}
.link-settings__hot-traffic-list {
  display: grid;
  gap: 0.5rem;
}
.link-settings__hot-traffic-item {
  display: grid;
  gap: 0.45rem;
  padding: 0.5rem 0.55rem;
  border: 1px solid rgb(68 126 164 / 38%);
  border-radius: 6px;
  background: rgb(9 27 44 / 72%);
}
.link-settings__hot-traffic-head {
  display: flex;
  align-items: flex-end;
  gap: 0.5rem;
}
.link-settings__hot-param--type {
  flex: 1;
}
.link-settings__hot-traffic-remove {
  margin-bottom: 2px;
  flex-shrink: 0;
}
.link-settings__hot-traffic-metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.45rem 0.55rem;
}
.link-settings__hot-param { display: grid; gap: 0.25rem; min-width: 0; }
.link-settings__hot-param > span { color: var(--console-text-muted); font-size: 11px; line-height: 1.3; }
.link-settings__hot-param :deep(.el-input-number),
.link-settings__hot-param :deep(.el-select) { width: 100%; }
.link-settings__rule-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 0.85rem; }
.link-settings__rule-grid :deep(.el-select) { width: 100%; }
.link-settings__rule-wide { grid-column: 1 / -1; }
@media (min-width: 961px) {
  :global(.el-dialog.link-settings-dialog > .el-dialog__body) { display: flex; overflow: hidden; }
  .link-settings__fields { flex: 1; min-width: 0; min-height: 0; grid-template-rows: minmax(0, 1fr); align-items: stretch; }
  .link-settings__column { overflow-y: auto; overscroll-behavior-y: contain; scrollbar-gutter: stable; padding-right: 2px; }
}
@media (max-width: 960px) {
  .link-settings__fields { grid-template-columns: 1fr; }
}
@media (max-width: 680px) {
  .link-settings__base-grid { grid-template-columns: 1fr; }
}
@media (max-width: 600px) {
  .link-settings__ber-scale { grid-template-columns: 1fr; }
  .link-settings__rule-grid { grid-template-columns: 1fr; }
  .link-settings__rule-wide { grid-column: auto; }
  .link-settings__hot-quick { grid-template-columns: 1fr; }
  .link-settings__hot-traffic-metrics { grid-template-columns: 1fr; }
}
</style>
