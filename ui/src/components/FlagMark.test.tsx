// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { FlagMark } from './FlagMark'

const art = vi.hoisted(() => ({ FLAG_ART: {} as Record<string, string> }))
vi.mock('../features/flagArt', () => art)

beforeEach(() => {
  art.FLAG_ART = {}
})
afterEach(cleanup)

describe('FlagMark', () => {
  it('draws nothing while there is no art', () => {
    const { container } = render(<FlagMark entity="Spain" />)
    expect(container.childNodes).toHaveLength(0)
  })

  it("draws the entity's flag once there is", () => {
    art.FLAG_ART = { ES: 'es.svg' }
    const { container } = render(<FlagMark entity="Canary Islands" />)
    const img = container.querySelector('img.flag-mark')
    expect(img?.getAttribute('src')).toBe('es.svg')
    expect(img?.getAttribute('alt')).toBe('')
    expect(img?.getAttribute('title')).toBe('Canary Islands')
  })

  it('draws nothing for an entity without a flag, or a flag without art', () => {
    art.FLAG_ART = { ES: 'es.svg' }
    for (const entity of ['Antarctica', 'France', null]) {
      const { container } = render(<FlagMark entity={entity} />)
      expect(container.childNodes).toHaveLength(0)
    }
  })
})
