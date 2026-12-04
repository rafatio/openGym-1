// The api writes Strava's FIT files with its own copy of the container (api/integrations/fit.js),
// since its image cannot import this one. The two have to stay the same byte for byte.
import { describe, expect, it } from 'vitest'
import { encodeFit, fitCrc, fitTime, BASE } from './fit-export.js'
import * as api from '../../../api/integrations/fit.js'

describe('FIT container parity with the api', () => {
  it('encodes the same messages to the same bytes', () => {
    const msgs = [
      { global: 0, fields: [[0, 'enum', 4], [1, 'uint16', 255], [3, 'uint32z', 7], [4, 'uint32', fitTime(Date.UTC(2026, 11, 3))]] },
      { global: 23, fields: [[27, 'string', 'openGym', 16], [5, 'uint16', undefined]] },
      { global: 225, fields: [[3, 'uint16', 9], [4, 'uint16', 110 * 16], [7, 'uint16', 15], [8, 'uint16', 0], [5, 'uint8', 1]] },
      { global: 225, fields: [[3, 'uint16', 70000], [4, 'uint16', -1], [7, 'uint16', 65534], [8, 'uint16', undefined], [5, 'uint8', 0]] },
    ]
    expect(Array.from(api.encodeFit(msgs))).toEqual(Array.from(encodeFit(msgs)))
    const bytes = Uint8Array.from([1, 2, 3, 250, 99])
    expect(api.fitCrc(bytes)).toBe(fitCrc(bytes))
    expect(api.BASE).toEqual(BASE)
    expect(api.fitTime(1796321759576)).toBe(fitTime(1796321759576))
  })
})
