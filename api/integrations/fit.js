// The FIT container, copied from frontend/src/lib/fit-export.js (the api image cannot import the
// frontend). Change both together: frontend/src/lib/fit-parity.test.js compares their bytes.
// Seconds between the Unix epoch and the FIT epoch.
export const FIT_EPOCH_OFFSET = 631065600
/** A JavaScript time (ms since 1970) as a FIT date_time (s since 1989-12-31). */
export const fitTime = ms => Math.max(0, Math.round(ms / 1000) - FIT_EPOCH_OFFSET)

// The FIT CRC-16 (CRC-16/ARC: polynomial 0x8005 reflected, start 0), a nibble at a time, the
// way the FIT SDK computes it.
const CRC_TABLE = [0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401,
  0xA001, 0x6C00, 0x7800, 0xB401, 0x5000, 0x9C01, 0x8801, 0x4400]
export function fitCrc(bytes, crc = 0) {
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]
    let tmp = CRC_TABLE[crc & 0xF]
    crc = (crc >> 4) & 0x0FFF
    crc = crc ^ tmp ^ CRC_TABLE[b & 0xF]
    tmp = CRC_TABLE[crc & 0xF]
    crc = (crc >> 4) & 0x0FFF
    crc = crc ^ tmp ^ CRC_TABLE[(b >> 4) & 0xF]
  }
  return crc
}

// The base types used here: [base type byte, size, invalid value]. A field left undefined is
// written as its type's invalid value, which is how FIT says "not recorded".
export const BASE = {
  enum: [0x00, 1, 0xFF],
  uint8: [0x02, 1, 0xFF],
  uint16: [0x84, 2, 0xFFFF],
  uint32: [0x86, 4, 0xFFFFFFFF],
  uint32z: [0x8C, 4, 0],
  string: [0x07, 0, 0],
}

const PROTOCOL_VERSION = 0x10   // 1.0: no developer fields, nothing a 1.0 reader cannot read
const PROFILE_VERSION = 2132    // 21.32

/**
 * Encode `messages` into a complete .fit file. A message is `{ global, fields }`, each field
 * `[number, type, value, size?]` (size only for a string). A local message type is defined the
 * first time a layout is used, and defined again only when the slot is reused for another.
 */
export function encodeFit(messages) {
  const out = []
  const u8 = v => out.push(v & 0xFF)
  const u16 = v => { u8(v); u8(v >>> 8) }
  const u32 = v => { u16(v & 0xFFFF); u16(v >>> 16) }
  const enc = typeof TextEncoder === 'function' ? new TextEncoder() : null
  const slots = new Map()   // layout signature -> local message type
  const owner = []          // local message type -> the signature it holds now
  let next = 0
  for (const m of messages) {
    const fields = m.fields.filter(Boolean).map(([num, type, value, size]) => {
      const [base, width, invalid] = BASE[type]
      return { num, type, value, base, invalid, size: type === 'string' ? Math.max(1, size || 1) : width }
    })
    const sig = m.global + ':' + fields.map(f => `${f.num}/${f.base}/${f.size}`).join(',')
    let local = slots.get(sig)
    if (local == null || owner[local] !== sig) {
      local = next
      next = (next + 1) % 16
      if (owner[local]) slots.delete(owner[local])
      owner[local] = sig
      slots.set(sig, local)
      // Definition record: header (bit 6 set), reserved, architecture 0 (little-endian), the
      // global message number, the field count, then number/size/base type per field.
      u8(0x40 | local); u8(0); u8(0); u16(m.global); u8(fields.length)
      for (const f of fields) { u8(f.num); u8(f.size); u8(f.base) }
    }
    u8(local)
    for (const f of fields) {
      const v = f.value == null || !Number.isFinite(Number(f.value)) && f.type !== 'string' ? null : f.value
      if (f.type === 'string') {
        // Null-terminated and padded to the defined size; cut on a whole character.
        let bytes = enc ? Array.from(enc.encode(String(v ?? ''))) : Array.from(String(v ?? ''), c => c.charCodeAt(0) & 0x7F)
        while (bytes.length > f.size - 1) {
          bytes = bytes.slice(0, f.size - 1)
          while (bytes.length && (bytes[bytes.length - 1] & 0xC0) === 0x80) bytes.pop()
          if (bytes.length && bytes[bytes.length - 1] >= 0xC0) bytes.pop()
        }
        for (let i = 0; i < f.size; i++) u8(bytes[i] ?? 0)
      } else {
        // A number that does not fit its type is not recorded rather than wrapped round.
        const n = v == null ? f.invalid : Math.round(Number(v))
        const max = f.size === 1 ? 0xFF : f.size === 2 ? 0xFFFF : 0xFFFFFFFF
        const val = n < 0 || n > max ? f.invalid : n
        if (f.size === 1) u8(val); else if (f.size === 2) u16(val); else u32(val)
      }
    }
  }
  const data = Uint8Array.from(out)
  const header = new Uint8Array(14)
  const hv = new DataView(header.buffer)
  header[0] = 14
  header[1] = PROTOCOL_VERSION
  hv.setUint16(2, PROFILE_VERSION, true)
  hv.setUint32(4, data.length, true)
  header.set([0x2E, 0x46, 0x49, 0x54], 8)   // ".FIT"
  hv.setUint16(12, fitCrc(header.subarray(0, 12)), true)
  const file = new Uint8Array(14 + data.length + 2)
  file.set(header, 0)
  file.set(data, 14)
  const crc = fitCrc(file.subarray(0, 14 + data.length))
  file[file.length - 2] = crc & 0xFF
  file[file.length - 1] = crc >> 8
  return file
}

