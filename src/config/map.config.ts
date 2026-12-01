import { requiresRuntimeEndpoints, runtimeEndpoints, serviceOrigin } from './runtime-endpoints'

/**
 * 地图服务地址：单入口内网包走同源 /tiles；离线包按页面主机名与运行配置端口；开发环境保持本机 4174。
 * 在创建图层时求值，确保运行配置加载后才生成瓦片地址。
 */
function mapServiceOrigin(): string {
  if (import.meta.env.MODE === 'lan') return ''
  const endpoints = runtimeEndpoints()
  if (endpoints) return serviceOrigin(endpoints.mapPort)
  if (requiresRuntimeEndpoints()) throw new Error('运行配置尚未加载，已拒绝使用默认地图地址。')
  return 'http://127.0.0.1:4174'
}

/** 浏览器端地图支持的配色主题。 */
export type MapTheme = 'dark' | 'light'

/** 浏览器端地图支持的底图类型。 */
export type MapBasemap = 'vector' | 'satellite'

/**
 * 浏览器端地图资源、默认状态和展示参数的唯一配置来源。
 * 普通数组保持深度只读，交给 Leaflet 前由消费者创建副本。
 */
export const MAP_CONFIG = {
  /** 矢量/卫星底图共用 Leaflet 瓦片模板，{z}/{x}/{y} 分别由 Leaflet 替换为缩放级别和瓦片横、纵坐标。 */
  resources: {
    vector: {
      /** 资源 TileJSON 中的西南、东北边界，每点为 [纬度, 经度]；范围外不请求不存在的瓦片。 */
      bounds: [[7.197594, 71.61502], [54.011569, 135.677601]],
      get tileUrl(): string { return `${mapServiceOrigin()}/tiles/china-taiwan-260823/{z}/{x}/{y}` },
      /** 保留版权来源元数据，供未来版权或关于页面使用。 */
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      /** 此矢量资源可原生提供的最高缩放级别；地图可继续缩放至全局上限。 */
      maxNativeZoom: 14,
    },
    satellite: {
      /** 卫星包 TileJSON 覆盖范围；坐标顺序为 [纬度, 经度]，与矢量范围独立。 */
      bounds: [[-66.530768, -0.043945], [66.530768, 157.543945]],
      get tileUrl(): string { return `${mapServiceOrigin()}/tiles/taiwan-strait-satellite/{z}/{x}/{y}` },
      /** 保留版权来源元数据，供未来版权或关于页面使用。 */
      attribution: 'VersaTiles - Satellite + Orthophotos',
      /** 此卫星资源可原生提供的最高缩放级别；地图可继续缩放至全局上限。 */
      maxNativeZoom: 12,
    },
  },
  /** 界面与控制器的默认状态；任务视图随后会通过 fitBounds(taskBounds) 调整实际视图。 */
  defaults: {
    theme: 'dark',
    basemap: 'vector',
    /** 底图地名、道路及水域文字；不影响节点名称、图例和经纬网。 */
    basemapLabelsVisible: false,
    zoom: 10,
    /** 是否默认显示经纬网，关闭后仍可通过图层按钮手动开启。 */
    gridVisible: false,
    /** 是否默认显示节点运动轨迹，关闭后仍可通过图层按钮手动开启。 */
    trailsVisible: false,
  },
  /** Leaflet 允许的最小/最大缩放级别，以及滚轮等交互吸附到的缩放步长。 */
  zoom: {
    min: 1,
    max: 24,
    snap: 1,
    /** 聚合作业无人机标记的最高缩放级别（含）。 */
    uavClusterMax: 10,
    /** 点击链路定位时的最高缩放级别，高于无人机聚合上限以便展开查看目标链路与端点。 */
    linkFocusMax: 13,
  },
  /** 任务区域的西南、东北边界；Leaflet 坐标顺序为 [纬度, 经度]。 */
  taskBounds: [[21.8, 117.0], [26.4, 123.0]],
  /** 传给 fitBounds 的 [水平, 垂直] 像素留白，避免任务区域紧贴地图边缘。 */
  fitPadding: [24, 24],
  /** 同节点对多类别的控制点总分离比例；曲线最大偏离约为端点距离的 4%。 */
  linkCurveSeparationRatio: 0.16,
  /** 每条曲线的分段数；采样循环包含两端，因此实际生成分段数加一的点。 */
  curveSampleCount: 32,
  /** 经纬网线的间隔，单位为度。 */
  gridIntervalDegrees: 0.5,
  /** 没有设备配置的遥测帧使用的示意半径（米），不代表实测覆盖。 */
  activeInterferenceRadiusMeters: 12000,
  /** 文件干扰节点范围圈的半径（显示约定，非 CSV 遥测、非引擎参数）：24 海里 × 1852 米/海里。 */
  fileInterferenceRadiusMeters: 24 * 1852,
  /** 指定文件节点的探测半径，单位米；仅地图示意，不代表 CSV 侦测证据或引擎参数。 */
  fileDetectionRadiiMeters: {
    jammer_station_01: 50_000,
    jammer_airborne_01: 50_000,
  } as Readonly<Record<string, number>>,
  /** 缺少探测范围配置或引擎探测距离时，默认探测范围相对干扰范围增加的余量（10 海里）。 */
  defaultDetectionMarginMeters: 10 * 1852,
  /** 单颗流星的尾迹占链路长度的比例，不随缩放增加流星数量。 */
  linkFlowTrailRatio: 0.12,
  /** 单颗流星的现实展示时长，不随播放倍速变化；不是发送周期或真实传输时延。 */
  linkFlowCycleSeconds: 1.4,
  /**
   * 卫星位置来源开关：
   * true：用数据位置（默认，卫星位于赤道同步轨道 0°N / 120°E）；
   * false：单卫星使用临时中心，多卫星按稳定 ID 等角度环绕中心。
   */
  useSatelliteDataPosition: true as boolean,
  /** 卫星临时位置（经度 120.827670° · 纬度 26.018571°） */
  temporarySatellitePosition: {
    longitude: 120.827670,
    latitude: 26.018571,
  },
  /** 临时卫星分布半径，以纬度度数表示；经度按中心纬度修正。仅用于示意。 */
  temporarySatelliteSpreadRadiusDegrees: 0.25,
  /** 卫星环绕起始角度（度）；45° 使多颗卫星在水平与垂直方向都拉开距离。 */
  temporarySatelliteStartAngleDegrees: 45,
  /** 右侧全链路状态表的 SNR / BER 列；只控制展示，不删除质量数据。 */
  showLinkQualityColumns: false as boolean,
  /**
   * 节点类型图标：场景平台类型及已确认的文件平台类型各用不同符号。
   * 未登记类型（含无法确定所属类型的文件记录）回退为圆点，不猜测类型。
   */
  nodeTypeGlyphs: {
    // 仅用基本几何符号，麒麟/Windows 常用中文字体均可显示，避免表情字体差异。
    REAR_COMMAND_NODE: '■',
    FORWARD_RELAY_NODE: '◆',
    GROUND_CLUSTER_COMMAND_NODE: '▼',
    AIRBORNE_MISSION_CLUSTER: '●',
    COMMUNICATION_SATELLITE: '▲',
    GROUND_JAMMER_DETECTION_STATION: '★',
    AIRBORNE_JAMMER_PLATFORM: '☆',
  } as Readonly<Record<string, string>>,
  /**
   * AFSIM 文件平台类型（参考模型名）到场景节点类型的对应；与生成器写出的参考模型名一致
   * （见 hot-links.ts），并兼容本地场景导入使用的旧类型名。未列出的类型不猜测。
   */
  filePlatformTypes: {
    REAR_COMM_PLATFORM: 'REAR_COMMAND_NODE',
    COMMAND_VEHICLE_PLATFORM: 'GROUND_CLUSTER_COMMAND_NODE',
    MISSION_UAV_PLATFORM: 'AIRBORNE_MISSION_CLUSTER',
    TIAN_TONG_SAT: 'COMMUNICATION_SATELLITE',
    SHEN_TONG_SAT: 'COMMUNICATION_SATELLITE',
    GROUND_JAMMER_STATION: 'GROUND_JAMMER_DETECTION_STATION',
    Command_Vehicle_PLATFORM: 'REAR_COMMAND_NODE',
    Drone_MISSION_AIRCRAFT: 'AIRBORNE_MISSION_CLUSTER',
  } as Readonly<Record<string, string>>,
  /** 用户提供的透明俯视图；静态 URL 由 Vite 打包，离线部署无需访问 Material 源目录。 */
  nodeTypeImages: {
    REAR_COMMAND_NODE: new URL('../../scripts/icons/Material/top_view_transparent_7_png/rear.png', import.meta.url).href,
    GROUND_CLUSTER_COMMAND_NODE: new URL('../../scripts/icons/Material/top_view_transparent_7_png/comand_vehical1.png', import.meta.url).href,
    FORWARD_RELAY_NODE: new URL('../../scripts/icons/Material/top_view_transparent_7_png/UAV.png', import.meta.url).href,
    AIRBORNE_MISSION_CLUSTER: new URL('../../scripts/icons/Material/top_view_transparent_7_png/UAV.png', import.meta.url).href,
    GROUND_JAMMER_DETECTION_STATION: new URL('../../scripts/icons/Material/top_view_transparent_7_png/jammer_station.png', import.meta.url).href,
    AIRBORNE_JAMMER_PLATFORM: new URL('../../scripts/icons/Material/top_view_transparent_7_png/jammer_airbround.png', import.meta.url).href,
    TIANTONG: new URL('../../scripts/icons/Material/top_view_transparent_7_png/tiantong_sat.png', import.meta.url).href,
    SHENTONG: new URL('../../scripts/icons/Material/top_view_transparent_7_png/shentong_sat.png', import.meta.url).href,
  } as Readonly<Record<string, string>>,
  // 俯视图素材的机头或车头相对地图正北的角度。
  nodeImageHeadings: {
    REAR_COMMAND_NODE: -90,
    GROUND_CLUSTER_COMMAND_NODE: 90,
    FORWARD_RELAY_NODE: 90,
    AIRBORNE_MISSION_CLUSTER: 90,
    GROUND_JAMMER_DETECTION_STATION: 90,
    AIRBORNE_JAMMER_PLATFORM: -90,
  } as Readonly<Partial<Record<string, number>>>,
  nodeFallbackGlyph: '○',
} as const

/**
 * 归一节点类型：场景类型原样返回，已知文件参考模型名换算为场景类型，卫星按编号兜底识别。
 * @returns 场景节点类型；无法确定时返回 undefined。
 */
export function nodeCategory(platform: { type?: string; platformId?: string; id?: string; name?: string }): string | undefined {
  if (isSatellitePlatform(platform)) return 'COMMUNICATION_SATELLITE'
  const type = platform.type ?? ''
  if (Object.hasOwn(MAP_CONFIG.nodeTypeGlyphs, type)) return type
  return MAP_CONFIG.filePlatformTypes[type]
}

/**
 * 返回节点类型对应的地图图标符号。
 * @param platform 节点类型与编号。
 * @returns 已识别类型的符号，未识别类型返回空心圆。
 */
export function nodeGlyph(platform: { type?: string; platformId?: string; id?: string; name?: string }): string {
  const category = nodeCategory(platform)
  return (category && MAP_CONFIG.nodeTypeGlyphs[category]) || MAP_CONFIG.nodeFallbackGlyph
}

/** 只按已知类型、卫星子类型或既有卫星 ID 选图；不根据显示名称猜测设备。 */
export function nodeIconUrl(platform: { type?: string; platformId?: string; id?: string; name?: string; satelliteType?: string }): string | undefined {
  const category = nodeCategory(platform)
  if (category !== 'COMMUNICATION_SATELLITE') return category ? MAP_CONFIG.nodeTypeImages[category] : undefined
  if (platform.type === 'TIAN_TONG_SAT') return MAP_CONFIG.nodeTypeImages.TIANTONG
  if (platform.type === 'SHEN_TONG_SAT') return MAP_CONFIG.nodeTypeImages.SHENTONG
  if (platform.satelliteType === 'TIANTONG' || platform.satelliteType === 'SHENTONG') return MAP_CONFIG.nodeTypeImages[platform.satelliteType]
  const id = platform.platformId ?? platform.id
  if (id === 'tiantong_sat') return MAP_CONFIG.nodeTypeImages.TIANTONG
  if (id === 'shentong_sat') return MAP_CONFIG.nodeTypeImages.SHENTONG
  return undefined
}

/**
 * 判断指定平台或节点是否为卫星。
 * 明确类型优先；仅在缺少类型时兼容已知日志 ID，不按名称或 ID 前缀猜测。
 */
export function isSatellitePlatform(platform?: {
  type?: string
  platformId?: string
  id?: string
  name?: string
} | null): boolean {
  if (!platform) return false
  if (platform.type) return ['COMMUNICATION_SATELLITE', 'TIAN_TONG_SAT', 'SHEN_TONG_SAT'].includes(platform.type)
  const id = platform.platformId ?? platform.id ?? ''
  return id === 'tiantong_sat' || id === 'shentong_sat'
}

/**
 * 根据 MAP_CONFIG 中的开关获取平台在地图展示时的有效经纬度坐标。
 * 开关为 false 时，单卫星居中，多卫星按稳定 ID 等角度环绕临时中心；
 * 开关为 true 时，卫星使用真实数据位置。非卫星平台始终使用自身数据位置。
 */
export function resolvePlatformCoordinates(
  platform: { longitude: number; latitude: number; type?: string; platformId?: string; id?: string; name?: string },
  platforms: readonly { type?: string; platformId?: string; id?: string; name?: string }[] = [platform],
): { longitude: number; latitude: number } {
  if (isSatellitePlatform(platform) && !MAP_CONFIG.useSatelliteDataPosition) {
    const center = MAP_CONFIG.temporarySatellitePosition
    const ids = [...new Set(platforms.filter(isSatellitePlatform).map(node => node.platformId ?? node.id ?? ''))].sort()
    const index = ids.indexOf(platform.platformId ?? platform.id ?? '')
    if (ids.length > 1 && index >= 0) {
      const angle = index * 2 * Math.PI / ids.length + MAP_CONFIG.temporarySatelliteStartAngleDegrees * Math.PI / 180
      const radius = MAP_CONFIG.temporarySatelliteSpreadRadiusDegrees
      return {
        longitude: center.longitude + radius * Math.cos(angle) / Math.cos(center.latitude * Math.PI / 180),
        latitude: center.latitude + radius * Math.sin(angle),
      }
    }
    return {
      longitude: center.longitude,
      latitude: center.latitude,
    }
  }
  return {
    longitude: platform.longitude,
    latitude: platform.latitude,
  }
}

const MAP_NODE_SUBLABEL_PREFIXES: Readonly<Record<string, string>> = {
  REAR_COMMAND_NODE: '公共服务平台后方节点C',
  FORWARD_RELAY_NODE: '公共服务平台前出节点R',
  GROUND_CLUSTER_COMMAND_NODE: '无人集群指挥车节点G',
  AIRBORNE_MISSION_CLUSTER: '无人机集群U',
  COMMUNICATION_SATELLITE: '通信卫星S',
  GROUND_JAMMER_DETECTION_STATION: '地面干扰站J',
  AIRBORNE_JAMMER_PLATFORM: '机载干扰平台J',
}

/** 生成态势地图与左侧节点摘要共用的中文编码副标签，避免界面暴露英文平台 ID。 */
export function formatNodeSublabel(
  platform: { type?: string; platformId?: string; id?: string; name?: string },
  categoryOrder: number,
): string {
  const category = nodeCategory(platform)
  const prefix = category ? MAP_NODE_SUBLABEL_PREFIXES[category] : undefined
  if (!prefix) return platform.platformId ?? platform.id ?? ''
  const codeLetter = prefix.at(-1)
  const explicitMatch = codeLetter && platform.name
    ? new RegExp(`(?:^|[^A-Za-z])${codeLetter}0*([1-9]\\d*)(?:$|[^0-9])`, 'u').exec(platform.name)
    : null
  const serial = explicitMatch ? Number(explicitMatch[1]) : categoryOrder
  return `${prefix}${serial}`
}

/** 按同类节点出现顺序生成中文编码映射（key 为 platformId 或 id）。 */
export function buildNodeSublabelMap(
  nodes: ReadonlyArray<{ type?: string; platformId?: string; id?: string; name?: string }>,
): ReadonlyMap<string, string> {
  const categoryCounters = new Map<string, number>()
  const sublabels = new Map<string, string>()
  for (const node of nodes) {
    const id = node.platformId ?? node.id
    if (!id) continue
    const key = nodeCategory(node) ?? ''
    const next = (categoryCounters.get(key) ?? 0) + 1
    categoryCounters.set(key, next)
    sublabels.set(id, formatNodeSublabel(node, next))
  }
  return sublabels
}
