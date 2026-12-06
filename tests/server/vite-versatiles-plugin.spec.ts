// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'

const { spawn, connect } = vi.hoisted(() => ({ spawn: vi.fn(), connect: vi.fn() }))
vi.mock('node:child_process', () => ({ spawn }))
vi.mock('node:net', () => ({ connect }))
vi.mock('node:fs/promises', () => ({ access: vi.fn().mockResolvedValue(undefined) }))

const { EventEmitter } = await import('node:' + 'events')
const pluginPath = '../../scripts/vite-versatiles-plugin.ts'
const { createVersaTilesPlugin } = await import(pluginPath)

const vector = { name: 'Shortbread', minzoom: 0, maxzoom: 14, bounds: [71.61502, 7.197594, 135.677601, 54.011569] }
const satellite = { name: 'VersaTiles - Satellite + Orthophotos', minzoom: 0, maxzoom: 12,
  bounds: [-0.043945, -66.530768, 157.543945, 66.530768], tile_format: 'image/webp', tile_type: 'raster' }

function sourceFor(url: string) {
  return url.includes('/china-taiwan-260823/') ? vector : satellite
}

function prepareColdStart() {
  const socket = Object.assign(new EventEmitter(), { setTimeout: vi.fn(), destroy: vi.fn() })
  connect.mockImplementation(() => {
    queueMicrotask(() => socket.emit('error', new Error('ECONNREFUSED')))
    return socket
  })
  const child = Object.assign(new EventEmitter(), {
    exitCode: null, signalCode: null as string | null,
    kill: vi.fn(() => { child.signalCode = 'SIGTERM'; return true }),
  })
  spawn.mockReturnValue(child)
  return child
}

afterEach(() => {
  spawn.mockReset()
  connect.mockReset()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('自启动时等待两份地图均就绪，允许已监听的服务暂时返回 503', async () => {
  const child = prepareColdStart()
  let satelliteRequests = 0
  vi.stubGlobal('fetch', async (url: string) => {
    if (!spawn.mock.calls.length) throw new Error('ECONNREFUSED')
    const source = sourceFor(url)
    if (source === satellite && ++satelliteRequests === 1) return new Response(null, { status: 503 })
    return Response.json(source)
  })
  await createVersaTilesPlugin().configureServer({ close: vi.fn() })
  expect(spawn).toHaveBeenCalledTimes(1)
  expect(satelliteRequests).toBe(2)
  expect(child.kill).not.toHaveBeenCalled()
})

it('自启动后始终缺少卫星底图，达到启动期限时回收自己的进程', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const child = prepareColdStart()
  vi.stubGlobal('fetch', async (url: string) => {
    if (!spawn.mock.calls.length) throw new Error('ECONNREFUSED')
    if (sourceFor(url) === vector) return Response.json(vector)
    vi.setSystemTime(Date.now() + 16_000)
    return new Response(null, { status: 503 })
  })
  await expect(createVersaTilesPlugin().configureServer({ close: vi.fn() })).rejects.toThrow('按时就绪')
  expect(child.kill).toHaveBeenCalledTimes(1)
})

it('启动前端口已有其他地图服务时拒绝启动', async () => {
  vi.stubGlobal('fetch', async (url: string) => Response.json(sourceFor(url) === vector ? vector : { name: 'other' }))
  await expect(createVersaTilesPlugin().configureServer({ close: vi.fn() })).rejects.toThrow('不匹配的服务')
  expect(spawn).not.toHaveBeenCalled()
})

it('启动前两份底图都匹配时复用现有服务', async () => {
  vi.stubGlobal('fetch', async (url: string) => Response.json(sourceFor(url)))
  await createVersaTilesPlugin().configureServer({ close: vi.fn() })
  expect(spawn).not.toHaveBeenCalled()
})
