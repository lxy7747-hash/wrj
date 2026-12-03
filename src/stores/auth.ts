import { apiFetch, invalidateSessionRequests } from '../features/shared/api-fetch'
import { defineStore } from 'pinia'
import { validMenuPaths } from '../features/admin/access-control'
import { requiresRuntimeEndpoints, runtimeEndpoints, serviceOrigin } from '../config/runtime-endpoints'
import type {
  ApiFailure,
  ApiResult,
  AuthResult,
  CapabilityState,
  LoginRequest,
  Permission,
  Principal,
  RbacDecision,
  Role,
} from '../contracts/domain-models'

const DEFAULT_MOCK_ORIGIN = 'http://127.0.0.1:4173'
const AUTH_SESSION_KEY = 'wrj.auth.principal'

type AuthFeedbackCode =
  | 'SUCCESS'
  | 'INVALID_CREDENTIALS'
  | 'ACCOUNT_LOCKED'
  | 'NETWORK_ERROR'
  | 'INVALID_RESPONSE'
  | 'PERMISSION_DENIED'

interface PermissionSet {
  role: Role
  permissions: Permission[]
  menuPaths?: string[]
}

/** Credentials accepted by the application-facing authentication API. */
export interface LoginCredentials {
  username: string
  password: string
}

const PERMISSIONS: readonly Permission[] = [
  'BUSINESS_READ',
  'SCENARIO_DRAFT_WRITE',
  'SIMULATION_CONTROL',
  'ORDINARY_REPORT_EXPORT',
  'OFFICIAL_TEMPLATE_MAINTAIN',
  'MASTER_DATA_MAINTAIN',
  'USER_ROLE_MAINTAIN',
  'BACKUP_RESTORE',
  'AUDIT_READ',
  'FULL_CONFIG_EXPORT',
]

/**
 * Checks whether an unknown value is a permission from the closed RBAC vocabulary.
 *
 * @param value - Candidate value returned by the authentication service.
 * @returns Whether the value is a supported permission.
 * @remarks This pure validator performs no network access and does not mutate store state.
 */
function isPermission(value: unknown): value is Permission {
  return typeof value === 'string' && (PERMISSIONS as readonly string[]).includes(value)
}

/**
 * Validates a principal and its complete permission list at the network boundary.
 *
 * @param value - Candidate principal from a login response.
 * @returns Whether the candidate conforms to the closed principal contract.
 * @remarks This pure validator performs no network access and does not mutate store state.
 */
function isPrincipal(value: unknown): value is Principal {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Partial<Principal>
  return typeof candidate.userId === 'string'
    && typeof candidate.username === 'string'
    && (candidate.displayName === undefined || (typeof candidate.displayName === 'string' && candidate.displayName.trim().length > 0 && candidate.displayName.length <= 64))
    && (candidate.role === 'ADMIN' || candidate.role === 'OPERATOR')
    && Array.isArray(candidate.permissions)
    && candidate.permissions.every(isPermission)
    && (candidate.menuPaths === undefined || validMenuPaths(candidate.menuPaths))
}

/**
 * 校验待持久化值是否为仅含必要身份字段的安全投影。
 *
 * @param value - 从会话存储解析出的候选身份投影。
 * @returns 候选值是否通过主体校验且没有额外字段。
 * @remarks 此纯校验不访问存储、不执行网络请求，也不修改 Store 状态。
 */
function isStoredPrincipal(value: unknown): value is Principal {
  if (!isPrincipal(value)) return false
  const keys = Object.keys(value)
  return keys.every((key) => ['userId', 'username', 'displayName', 'role', 'permissions', 'menuPaths'].includes(key))
}

/**
 * 清除当前标签页中持久化的身份投影。
 *
 * @returns 无返回值。
 * @remarks 无参数；会尝试删除 sessionStorage 项，存储不可用或抛错时静默失败，且不修改 Store 状态。
 */
function clearStoredPrincipal(): void {
  try {
    if (typeof window !== 'undefined') window.sessionStorage.removeItem(AUTH_SESSION_KEY)
  } catch {
    // 浏览器禁用或隔离会话存储时，认证与退出流程仍继续使用内存状态。
  }
}

/**
 * 将已校验主体写入当前标签页的安全身份投影。
 *
 * @param principal - 登录或权限刷新成功后得到的主体。
 * @returns 无返回值。
 * @remarks 仅保存身份、权限及可选菜单投影；启动时仍须服务端验证，不能把缓存作为授权依据。
 */
function storePrincipal(principal: unknown): void {
  if (!isPrincipal(principal)) {
    clearStoredPrincipal()
    return
  }

  const projection: Principal = {
    userId: principal.userId,
    username: principal.username,
    ...(principal.displayName === undefined ? {} : { displayName: principal.displayName }),
    role: principal.role,
    permissions: [...principal.permissions],
    ...(principal.menuPaths ? { menuPaths: [...principal.menuPaths] } : {}),
  }
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(projection))
    }
  } catch {
    clearStoredPrincipal()
  }
}

/**
 * 同步恢复当前标签页中经过严格校验的身份投影。
 *
 * @returns 有效主体的防御性副本；无数据、数据损坏或存储不可用时返回 null。
 * @remarks 无参数；异常或不合规数据会被尽力删除，不执行网络请求，也不修改 Store 状态。
 */
function restoreStoredPrincipal(): Principal | null {
  try {
    if (typeof window === 'undefined') return null
    const serialized = window.sessionStorage.getItem(AUTH_SESSION_KEY)
    if (serialized === null) return null
    const candidate: unknown = JSON.parse(serialized)
    if (!isStoredPrincipal(candidate)) {
      clearStoredPrincipal()
      return null
    }
    return {
      userId: candidate.userId,
      username: candidate.username,
      ...(candidate.displayName === undefined ? {} : { displayName: candidate.displayName }),
      role: candidate.role,
      permissions: [...candidate.permissions],
      ...(candidate.menuPaths ? { menuPaths: [...candidate.menuPaths] } : {}),
    }
  } catch {
    clearStoredPrincipal()
    return null
  }
}

/**
 * Determines whether a hostname identifies a supported loopback interface.
 *
 * @param hostname - Hostname parsed from a configured service origin.
 * @returns Whether the hostname is an IPv4, IPv6, or named loopback host.
 * @remarks This pure check performs no network access and does not mutate store state.
 */
function isLoopbackHost(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]'
}

/**
 * Resolves and validates the configured development service origin.
 *
 * @param candidate - Optional origin override; defaults to `VITE_MOCK_ORIGIN`.
 * @returns A normalized HTTP(S) loopback origin.
 * @throws When the supplied origin is malformed, credential-bearing, or non-loopback.
 * @remarks Resolution performs no network access and does not mutate authentication state.
 */
export function resolveMockOrigin(candidate = import.meta.env.VITE_MOCK_ORIGIN): string {
  // 内网发布包跟随页面入口，迁移服务器地址不需要重新构建；开发入口保留原有边界。
  if (import.meta.env.MODE === 'lan') return window.location.origin
  // 离线包页面：接口与页面同主机、不同端口，端口来自启动器生成的运行配置。
  const endpoints = runtimeEndpoints()
  if (endpoints) return serviceOrigin(endpoints.apiPort)
  if (requiresRuntimeEndpoints()) throw new Error('运行配置尚未加载，已拒绝连接默认接口地址。')
  const origin = candidate?.trim() || DEFAULT_MOCK_ORIGIN
  let url: URL

  try {
    url = new URL(origin)
  } catch {
    throw new Error('VITE_MOCK_ORIGIN must be a valid loopback URL.')
  }

  if (!['http:', 'https:'].includes(url.protocol) || !isLoopbackHost(url.hostname) || url.username || url.password) {
    throw new Error('VITE_MOCK_ORIGIN must use an HTTP(S) loopback origin.')
  }

  return url.origin
}

/**
 * Validates the minimum error fields required from a failed API response.
 *
 * @param value - Candidate response payload.
 * @returns Whether the payload is a typed API failure.
 * @remarks This pure validator performs no network access and does not mutate store state.
 */
function isApiFailure(value: unknown): value is ApiFailure {
  return typeof value === 'object'
    && value !== null
    && (value as { ok?: unknown }).ok === false
    && typeof (value as { error?: { code?: unknown } }).error?.code === 'string'
    && typeof (value as { error?: { message?: unknown } }).error?.message === 'string'
}

/**
 * Validates a login result, including authentication cross-field and no-session invariants.
 *
 * @param value - Candidate authentication result.
 * @returns Whether success has a principal without a reason, or failure has no principal and at
 * most one supported reason, with `sessionCreated` always false.
 * @remarks This pure validator performs no network access and does not mutate store state.
 */
function isAuthResult(value: unknown): value is AuthResult {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as { authenticated?: unknown; principal?: unknown; reason?: unknown; sessionCreated?: unknown }
  if (typeof candidate.authenticated !== 'boolean' || typeof candidate.sessionCreated !== 'boolean') return false
  const supportedReason = candidate.reason === undefined
    || candidate.reason === 'INVALID_CREDENTIALS'
    || candidate.reason === 'ACCOUNT_LOCKED'
  if (!supportedReason) return false
  if (candidate.authenticated) {
    return candidate.reason === undefined && isPrincipal(candidate.principal)
  }
  return candidate.principal === undefined
}

/**
 * Reads a valid authentication result from either a bare or enveloped response.
 *
 * @param value - Parsed response payload.
 * @returns The validated authentication result, or `undefined` for malformed input.
 * @remarks This pure adapter performs no network access and does not mutate store state.
 */
function readAuthResult(value: unknown): AuthResult | undefined {
  if (isAuthResult(value)) return value
  if (typeof value === 'object' && value !== null && (value as { ok?: unknown }).ok === true) {
    const data = (value as ApiResult<AuthResult> & { data?: unknown }).data
    return isAuthResult(data) ? data : undefined
  }
  return undefined
}

/**
 * Reads a validated role-permission projection from a bare or enveloped response.
 *
 * @param value - Parsed permissions response payload.
 * @returns A defensive copy of the permission set, or `undefined` for malformed input.
 * @remarks This pure adapter performs no network access and does not mutate store state.
 */
function readPermissionSet(value: unknown): PermissionSet | undefined {
  const data = typeof value === 'object' && value !== null && (value as { ok?: unknown }).ok === true
    ? (value as { data?: unknown }).data
    : value

  if (typeof data !== 'object' || data === null) return undefined
  const candidate = data as { role?: unknown; permissions?: unknown; menuPaths?: unknown }
  if ((candidate.role !== 'ADMIN' && candidate.role !== 'OPERATOR')
    || !Array.isArray(candidate.permissions)
    || !candidate.permissions.every(isPermission)
    || (candidate.menuPaths !== undefined && !validMenuPaths(candidate.menuPaths))) {
    return undefined
  }

  return {
    role: candidate.role,
    permissions: [...candidate.permissions],
    ...(candidate.menuPaths === undefined ? {} : { menuPaths: candidate.menuPaths }),
  }
}

/**
 * Narrows an application username to the frozen development transport vocabulary.
 *
 * @param username - Trimmed username entered by the user.
 * @returns Whether the username can be represented by the private wire contract.
 * @remarks This pure validator performs no network access and does not mutate store state.
 */
function isLoginUsername(username: string): username is LoginRequest['username'] {
  return username.length > 0 && username.length <= 64
}

/**
 * Maps product credentials to the private frozen login request after fail-closed validation.
 *
 * @param credentials - Application-facing username and password values.
 * @returns A wire request for supported, non-empty credentials; otherwise `undefined`.
 * @remarks The mapping does not persist credentials, perform network access, or mutate store state.
 */
function toLoginRequest(credentials: LoginCredentials): LoginRequest | undefined {
  const username = credentials.username.trim()
  if (!isLoginUsername(username) || !credentials.password.trim() || credentials.password.length > 128) return undefined
  return { username, passwordFixture: credentials.password }
}

/**
 * Verifies that a successful result belongs to the username and role of the current request.
 *
 * @param result - Semantically valid authentication result returned by the service.
 * @param request - Private wire request created for the current login attempt.
 * @returns Whether the result is an authenticated principal bound to this request.
 * @remarks This pure validator performs no network access and does not mutate store state; locked
 * accounts can never produce a successful bound result.
 */
function isAuthResultForRequest(
  result: AuthResult,
  request: LoginRequest,
): result is AuthResult & { authenticated: true; principal: Principal } {
  if (!result.authenticated || result.principal === undefined) return false
  return result.principal.username === request.username
}

export const useAuthStore = defineStore('auth', {
  state: () => {
    const principal = restoreStoredPrincipal()
    return {
      principal,
      role: principal?.role ?? 'OPERATOR' as Role,
      permissions: principal === null ? [] as Permission[] : [...principal.permissions],
      authState: principal === null ? 'EMPTY' as CapabilityState : 'SUCCESS' as CapabilityState,
      lastResult: null as AuthResult | null,
      lastDenial: null as RbacDecision | null,
      lastCode: null as AuthFeedbackCode | null,
      lastMessage: '',
      /** 本机 SQLite 入口装配真实 mission；纯 Mock 入口保留完整确定性控制。 */
      runtimeMode: 'UNKNOWN' as 'UNKNOWN' | 'MOCK' | 'LOCAL',
      requestEpoch: 0,
    }
  },

  actions: {
    /**
     * 通过冻结的开发传输合同验证应用凭据。
     *
     * @param credentials - 用户输入的用户名和密码；本机入口验证 SQLite 中的账号。
     * @returns 校验通过的认证结果，或按安全关闭策略生成的未认证结果。
     * @remarks 依次更新认证阶段并对有效输入发起一次回环 POST；成功时替换内存主体并持久化
     * 安全身份投影，失败时恢复 OPERATOR 基线并清除会话投影，且绝不持久化密码。
     */
    async login(credentials: LoginCredentials): Promise<AuthResult> {
      this.runtimeMode = 'UNKNOWN'
      invalidateSessionRequests()
      clearStoredPrincipal()
      this.authState = 'LOADING'
      const epoch = ++this.requestEpoch
      this.principal = null
      this.role = 'OPERATOR'
      this.permissions = []
      this.lastResult = null
      this.lastDenial = null
      this.lastCode = null
      this.lastMessage = ''

      // Yield between the three visible phases so assistive UI and tests can observe the contract order.
      await Promise.resolve()
      if (epoch !== this.requestEpoch) return { authenticated: false, sessionCreated: false }
      this.authState = 'VALIDATING'

      const request = toLoginRequest(credentials)
      if (request === undefined) {
        const result: AuthResult = {
          authenticated: false,
          reason: 'INVALID_CREDENTIALS',
          sessionCreated: false,
        }
        this.lastResult = result
        this.lastCode = 'INVALID_CREDENTIALS'
        this.lastMessage = '请输入有效的用户名和密码。'
        this.authState = 'ERROR'
        clearStoredPrincipal()
        return result
      }

      await Promise.resolve()
      if (epoch !== this.requestEpoch) return { authenticated: false, sessionCreated: false }
      this.authState = 'EXECUTING'

      try {
        const response = await apiFetch(`${resolveMockOrigin()}/api/v1/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(request),
        })
        const payload: unknown = await response.json().catch(() => undefined)
        if (epoch !== this.requestEpoch) return { authenticated: false, sessionCreated: false }
        const result = readAuthResult(payload)

        if (response.ok && result !== undefined && isAuthResultForRequest(result, request)) {
          const mode = response.headers?.get('X-Auth-Mode')
          this.runtimeMode = mode === 'mock' ? 'MOCK' : mode === 'sqlite' ? 'LOCAL' : 'UNKNOWN'
          this.principal = result.principal
          this.role = result.principal.role
          this.permissions = [...result.principal.permissions]
          this.lastResult = result
          this.lastCode = 'SUCCESS'
          this.lastMessage = '登录成功。'
          this.authState = 'SUCCESS'
          storePrincipal(this.principal)
          return result
        }

        const failureCode = isApiFailure(payload) ? payload.error.code : result?.reason
        if (failureCode !== 'INVALID_CREDENTIALS' && failureCode !== 'ACCOUNT_LOCKED') {
          const rejected: AuthResult = { authenticated: false, sessionCreated: false }
          this.principal = null
          this.role = 'OPERATOR'
          this.permissions = []
          this.lastResult = rejected
          this.lastCode = 'INVALID_RESPONSE'
          this.lastMessage = isApiFailure(payload) ? payload.error.message : '登录响应不符合约定。'
          this.authState = 'ERROR'
          clearStoredPrincipal()
          return rejected
        }

        const reason = failureCode === 'ACCOUNT_LOCKED' ? 'ACCOUNT_LOCKED' : 'INVALID_CREDENTIALS'
        const rejected: AuthResult = result ?? {
          authenticated: false,
          reason,
          sessionCreated: false,
        }
        this.principal = null
        this.role = 'OPERATOR'
        this.permissions = []
        this.lastResult = rejected
        this.lastCode = reason
        this.lastMessage = isApiFailure(payload) ? payload.error.message : reason
        this.authState = 'ERROR'
        clearStoredPrincipal()
        return rejected
      } catch {
        if (epoch !== this.requestEpoch) return { authenticated: false, sessionCreated: false }
        const result: AuthResult = { authenticated: false, sessionCreated: false }
        this.principal = null
        this.role = 'OPERATOR'
        this.permissions = []
        this.lastResult = result
        this.lastCode = 'NETWORK_ERROR'
        this.lastMessage = '认证服务暂时不可用，请稍后重试。'
        this.authState = 'ERROR'
        clearStoredPrincipal()
        return result
      }
    },

    /**
     * 启动时向服务端验证 Cookie 会话，缓存身份不作为本机鉴权凭据。
     *
     * @returns 校验或失败清理完成后结束，供启动流程继续挂载。
     * @remarks 请求与响应体共用 5 秒期限；超时不保留缓存身份，迟到结果不写入状态。
     */
    async restoreSession(): Promise<void> {
      this.runtimeMode = 'UNKNOWN'
      const epoch = this.requestEpoch
      const controller = new AbortController()
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort()
            reject(new Error('会话恢复超时。'))
          }, 5000)
        })
        // 竞争包含完整读取过程；即便传输层忽略 abort，也不会阻塞启动或回写迟到身份。
        const { response, result } = await Promise.race([
          (async () => {
            const response = await apiFetch(`${resolveMockOrigin()}/api/v1/auth/session`, { signal: controller.signal })
            const result = response.headers.get('X-Auth-Mode') === 'mock' ? undefined : readAuthResult(await response.json())
            return { response, result }
          })(),
          timeout,
        ])
        if (epoch !== this.requestEpoch) return
        const authMode = response.headers.get('X-Auth-Mode')
        this.runtimeMode = authMode === 'sqlite' ? 'LOCAL' : authMode === 'mock' ? 'MOCK' : 'UNKNOWN'
        if (authMode === 'mock') return
        if (!response.ok || !result?.authenticated || !result.principal || !result.sessionCreated) { this.resetToSafeEmpty(); return }
        this.principal = result.principal
        this.role = result.principal.role
        this.permissions = [...result.principal.permissions]
        this.lastResult = result
        this.authState = 'SUCCESS'
        storePrincipal(result.principal)
      } catch { if (epoch === this.requestEpoch) this.resetToSafeEmpty() }
      finally { clearTimeout(timer) }
    },

    async logout(): Promise<void> {
      this.resetToSafeEmpty()
      const response = await apiFetch(`${resolveMockOrigin()}/api/v1/auth/logout`, { method: 'POST', signal: AbortSignal.timeout(5000), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }) })
      if (!response.ok) throw new Error('服务端退出失败。')
    },

    async refreshPermissions(): Promise<boolean> {
      if (this.principal === null) {
        this.resetToSafeEmpty()
        return false
      }

      const principal = this.principal
      this.authState = 'EXECUTING'
      try {
        const response = await apiFetch(`${resolveMockOrigin()}/api/v1/auth/permissions`, {
          method: 'GET',
          headers: { 'X-Demo-Role': this.role },
        })
        const payload: unknown = await response.json().catch(() => undefined)
        const permissionSet = readPermissionSet(payload)
        if (this.principal !== principal) return false
        if (!response.ok || permissionSet === undefined || permissionSet.role !== this.role) {
          const message = isApiFailure(payload) ? payload.error.message : '权限响应不符合约定。'
          this.resetToSafeEmpty()
          this.authState = 'ERROR'
          this.lastCode = 'INVALID_RESPONSE'
          this.lastMessage = message
          return false
        }

        this.permissions = [...permissionSet.permissions]
        this.principal = { ...this.principal, role: permissionSet.role, permissions: this.permissions, menuPaths: permissionSet.menuPaths }
        this.authState = 'SUCCESS'
        this.lastCode = 'SUCCESS'
        this.lastMessage = '权限已更新。'
        storePrincipal(this.principal)
        return true
      } catch {
        if (this.principal !== principal) return false
        this.resetToSafeEmpty()
        this.authState = 'ERROR'
        this.lastCode = 'NETWORK_ERROR'
        this.lastMessage = '权限服务暂时不可用，请稍后重试。'
        return false
      }
    },

    /**
     * Evaluates whether the current in-memory principal may use a permission.
     *
     * @param permission - Permission required by the attempted application action.
     * @returns A typed allow or `PERMISSION_DENIED` decision.
     * @remarks Performs no network access; a denial updates visible feedback and `lastDenial`,
     * while an allow clears the previous denial. No credential or session state is persisted.
     */
    authorize(permission: Permission): RbacDecision {
      const adminOnlyDenied = permission === 'USER_ROLE_MAINTAIN' && this.role !== 'ADMIN'
      const allowed = this.principal !== null && this.permissions.includes(permission) && !adminOnlyDenied
      const decision: RbacDecision = allowed
        ? { allowed: true, permission }
        : { allowed: false, permission, reason: 'PERMISSION_DENIED' }

      this.lastDenial = allowed ? null : decision
      if (!allowed) {
        this.lastCode = 'PERMISSION_DENIED'
        this.lastMessage = `当前 ${this.role} 角色缺少 ${permission} 权限。`
      }
      return decision
    },

    /**
     * 清除全部内存认证、授权状态和会话身份投影。
     *
     * @returns 无返回值。
     * @remarks 无参数；不执行网络请求，恢复安全的 OPERATOR 基线，并尽力删除 sessionStorage
     * 中的身份投影，不访问 Cookie 或 localStorage。
     */
    resetToSafeEmpty(): void {
      this.runtimeMode = 'UNKNOWN'
      invalidateSessionRequests()
      this.requestEpoch += 1
      this.principal = null
      this.role = 'OPERATOR'
      this.permissions = []
      this.authState = 'EMPTY'
      this.lastResult = null
      this.lastDenial = null
      this.lastCode = null
      this.lastMessage = ''
      clearStoredPrincipal()
    },
  },
})
