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
        return Promise.resolve(mockResponse(url.includes('page=1&') || url.endsWith('page=1') ? starred : []))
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
  it('requests fixed pages at once and keeps them in order, skipping failed or timed-out pages', async () => {
    const fetchMock = vi.fn((url: string) => {
      const page = new URL(url).searchParams.get('page')
      if (page === '3') return Promise.reject(new DOMException('timed out', 'TimeoutError'))
      return Promise.resolve({ ok: page !== '2', json: () => Promise.resolve(Number(page) <= 4 ? [{ id: Number(page) }] : []) })
    })
    vi.stubGlobal('fetch', fetchMock)
    const items = await fetchStarredPages('testuser', undefined)
    expect(items.map(i => i.id)).toEqual([1, 4])
    expect(fetchMock).toHaveBeenCalledTimes(6)
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.github.com/users/testuser/starred?per_page=50&page=1')
  })
})
