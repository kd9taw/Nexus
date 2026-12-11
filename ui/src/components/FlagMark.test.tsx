// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { FlagLine, FlagMark } from './FlagMark'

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
    const img = container.querySelector('.flag-mark > img')
    expect(img?.getAttribute('src')).toBe('es.svg')
    expect(img?.getAttribute('alt')).toBe('')
    expect(img?.hasAttribute('title')).toBe(false)
    expect(container.querySelector('.flag-mark')?.getAttribute('aria-hidden')).toBe('true')
  })

  it('says the country where no words beside it do', () => {
    art.FLAG_ART = { ES: 'es.svg' }
    const { container, getByRole } = render(<FlagMark entity="Canary Islands" named />)
    expect(getByRole('img', { name: 'Canary Islands' }).getAttribute('title')).toBe('Canary Islands')
    expect(container.querySelector('[aria-hidden]')).toBeNull()
  })

  it('leaves the words it stands by as they were where there is no flag', () => {
    art.FLAG_ART = { ES: 'es.svg' }
    expect(render(<FlagLine entity="Antarctica">Antarctica</FlagLine>).container.innerHTML).toBe('Antarctica')
    const { container } = render(<FlagLine entity="Spain">Spain</FlagLine>)
    expect(container.textContent).toBe('Spain')
    expect(container.querySelector('.flag-line > .flag-mark > img')).not.toBeNull()
  })

  it('draws nothing for an entity without a flag, or a flag without art', () => {
    art.FLAG_ART = { ES: 'es.svg' }
    for (const entity of ['Antarctica', 'France', null]) {
      const { container } = render(<FlagMark entity={entity} />)
      expect(container.childNodes).toHaveLength(0)
    }
  })
})
