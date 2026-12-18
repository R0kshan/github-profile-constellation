import { describe, it, expect, beforeAll, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { generateConstellation, fetchStarredPages } from '../generateConstellation'

const FIXTURES = resolve(__dirname, '__fixtures__')

const MOCK_TIMESTAMP = 1_725_000_000_000

function mockResponse(data: unknown, asText = false) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: () => Promise.resolve(data),
    text: () => Promise.resolve(asText ? (data as string) : JSON.stringify(data)),
  }
}

describe('generateConstellation', () => {
  beforeAll(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(MOCK_TIMESTAMP))

    const user = JSON.parse(readFileSync(resolve(FIXTURES, 'user.json'), 'utf-8'))
    const repos = JSON.parse(readFileSync(resolve(FIXTURES, 'repos.json'), 'utf-8'))
    const starred = JSON.parse(readFileSync(resolve(FIXTURES, 'starred.json'), 'utf-8'))
    const linguistYml = readFileSync(resolve(FIXTURES, 'linguist.yml'), 'utf-8')

    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.includes('api.github.com/users/') && !url.includes('/repos') && !url.includes('/starred')) {
        return Promise.resolve(mockResponse(user))
      }
      if (url.includes('/repos')) {
        return Promise.resolve(mockResponse(repos))
      }
      if (url.includes('/starred')) {
        return Promise.resolve(mockResponse(starred))
      }
      if (url.includes('raw.githubusercontent.com')) {
        return Promise.resolve(mockResponse(linguistYml, true))
      }
      return Promise.resolve(mockResponse({}))
    }))
  })

  it('generates deterministic SVG output for testuser', async () => {
    const svg = await generateConstellation('testuser')
    const fixturePath = resolve(FIXTURES, 'expected.svg')
    await expect(svg).toMatchFileSnapshot(fixturePath)
  })
})

describe('fetchStarredPages', () => {
  it('fetches pages 2..last in parallel, in order, skipping failed or timed-out pages', async () => {
    const base = 'https://api.github.com/user/1/starred?per_page=100'
    const first = {
      ok: true,
      headers: { get: () => `<${base}&page=2>; rel="next", <${base}&page=5>; rel="last"` },
      json: () => Promise.resolve([{ id: 1 }]),
    } as unknown as Response
    const fetchMock = vi.fn((url: string) => {
      const page = new URL(url).searchParams.get('page')
      if (page === '4') return Promise.reject(new DOMException('timed out', 'TimeoutError'))
      return Promise.resolve({ ok: page !== '3', json: () => Promise.resolve([{ id: Number(page) }]) })
    })
    vi.stubGlobal('fetch', fetchMock)
    const items = await fetchStarredPages(first, undefined)
    expect(items.map(i => i.id)).toEqual([1, 2, 5])
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('returns an empty starfield when the first page times out', async () => {
    expect(await fetchStarredPages(null, undefined)).toEqual([])
  })
})
