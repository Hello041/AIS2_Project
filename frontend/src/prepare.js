// 업로드 전처리: 서버가 MPO로 거절하는 JPEG만 일반 JPEG로 바꾼다.
//
// iPhone HDR 사진처럼 JPEG 안에 APP2 'MPF'(여러 장 묶음)와 보조 이미지(HDR 게인맵)가 든 파일을 서버 Pillow 10.4.0은
// "MPO"로 인식하고, 서버 허용 형식(JPEG·PNG·WEBP)이 아니라서 400을 낸다 (2026-11-29 iPhone Safari에서 확인).
// 앱(app/src/lib/prepare.ts)은 기기에서 다시 압축해 보내지만, 웹은 다시 압축하지 않는다:
//   - MPF 세그먼트를 지우고, 주 이미지의 EOI 뒤에 붙은 보조 이미지를 잘라 낸다.
//   - 주 이미지의 압축 데이터는 그대로이므로 서버가 MPO의 첫 장을 읽을 때와 같은 픽셀이 된다(화질·해상도 손실 없음).
//   - 브라우저 canvas 크기 제한(iOS Safari)이나 재압축으로 인한 점수 변화가 없다.
// 잃는 것: HDR 게인맵(보조 이미지)과 MPF 색인. EXIF 등 나머지 메타데이터는 남는다(서버는 방향 태그만 읽는다).
//
// 판정 규칙은 서버 Pillow 10.4.0 JpegImagePlugin.jpeg_factory와 앱 imageFormat.ts를 따른다:
//   MPF가 없음 → JPEG / MPF의 이미지 수가 1 이하 → JPEG / 주 이미지 APP1에 ' hdrgm:Version="'(Ultra HDR) → JPEG
//   그 밖에 MPF가 있으면 → MPO(서버 400) 또는 결과를 확신할 수 없음 → 변환한다.
// 서버 Pillow 버전이 바뀌면 이 규칙을 다시 확인한다.

export const SERVER_MAX_BYTES = 10 * 1024 * 1024
export const SERVER_MAX_PIXELS = 25_000_000
export const SERVER_MIN_SIDE = 32
const PILLOW_ULTRA_HDR_NEEDLE = ' hdrgm:Version="'

/** 전처리 실패. message는 사용자에게 보여 줄 문구. */
export class PrepareError extends Error {
  constructor(message) {
    super(message)
    this.name = 'PrepareError'
  }
}

const CONVERT_FAILED =
  '이 사진은 HDR 정보 등 여러 이미지가 묶인 JPEG라서 분석용 형식으로 바꾸려 했지만 실패했습니다. ' +
  '사진 앱에서 JPEG로 내보내거나 다른 사진으로 다시 시도해 주세요.'

const u16 = (b, i) => (b[i] << 8) | b[i + 1]
const ascii = (b, start, len) => String.fromCharCode(...b.subarray(start, start + len))

function includesAscii(bytes, needle) {
  const n = needle.length
  outer: for (let i = 0; i + n <= bytes.length; i++) {
    for (let k = 0; k < n; k++) if (bytes[i + k] !== needle.charCodeAt(k)) continue outer
    return true
  }
  return false
}

/** MPF(TIFF 구조)에서 NumberOfImages(0xB001)를 읽는다. 구조가 깨졌으면 valid=false. */
function parseMpf(t) {
  if (t.length < 8) return { valid: false }
  const le = t[0] === 0x49 && t[1] === 0x49
  if (!le && !(t[0] === 0x4d && t[1] === 0x4d)) return { valid: false }
  const r16 = (i) => (le ? t[i] | (t[i + 1] << 8) : (t[i] << 8) | t[i + 1])
  const r32 = (i) =>
    le
      ? (t[i] | (t[i + 1] << 8) | (t[i + 2] << 16) | (t[i + 3] << 24)) >>> 0
      : ((t[i] << 24) | (t[i + 1] << 16) | (t[i + 2] << 8) | t[i + 3]) >>> 0
  if (r16(2) !== 42) return { valid: false }
  const ifd = r32(4)
  if (ifd + 2 > t.length) return { valid: false }
  for (let k = 0; k < r16(ifd); k++) {
    const e = ifd + 2 + k * 12
    if (e + 12 > t.length) return { valid: false }
    if (r16(e) === 0xb001) {
      if (r16(e + 2) !== 4 || r32(e + 4) !== 1) return { valid: false }
      return { valid: true, images: r32(e + 8) }
    }
  }
  return { valid: false }
}

/**
 * JPEG 헤더(SOS 전까지)를 읽는다. 반환: { width, height, mpfSegments: [{start, end}], mpf, ultraHdr, sosOffset }.
 * 헤더가 깨졌으면 null.
 */
export function readJpegHeader(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null
  const info = { width: 0, height: 0, mpfSegments: [], mpf: null, ultraHdr: false, sosOffset: -1 }
  let pos = 2
  for (let guard = 0; guard < 1024 && pos + 4 <= b.length; guard++) {
    if (b[pos] !== 0xff) return null
    const marker = b[pos + 1]
    if (marker === 0xff) {
      pos += 1 // 채움 바이트
      continue
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      pos += 2
      continue
    }
    if (marker === 0xda) {
      info.sosOffset = pos
      return info.width && info.height ? info : null
    }
    if (marker === 0xd9) return null
    const len = u16(b, pos + 2)
    if (len < 2 || pos + 2 + len > b.length) return null
    const segStart = pos + 4
    const segEnd = pos + 2 + len
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
    if (isSof && !info.width && segEnd - segStart >= 5) {
      info.height = u16(b, segStart + 1)
      info.width = u16(b, segStart + 3)
    } else if (marker === 0xe2 && segEnd - segStart >= 4 && ascii(b, segStart, 4) === 'MPF\x00') {
      info.mpfSegments.push({ start: pos, end: segEnd })
      info.mpf = parseMpf(b.subarray(segStart + 4, segEnd)) // Pillow처럼 마지막 MPF가 앞의 것을 덮는다
    } else if (marker === 0xe1 && includesAscii(b.subarray(segStart, segEnd), PILLOW_ULTRA_HDR_NEEDLE)) {
      info.ultraHdr = true
    }
    pos = segEnd
  }
  return null
}

/** 서버 Pillow 10.4.0이 이 JPEG를 MPO로 열 수 있는지(=변환이 필요한지). */
export function needsConversion(header) {
  if (!header || !header.mpf) return false // MPF 없음 → JPEG
  if (header.mpf.valid && header.mpf.images <= 1) return false // 1장 → JPEG
  if (header.mpf.valid && header.ultraHdr) return false // Ultra HDR → Pillow가 JPEG로 처리
  return true // MPO, 또는 MPF가 깨져 서버 결과를 확신할 수 없음
}

/** 첫 SOS 이후 처음 나오는 EOI(FFD9)의 끝 위치. 압축 데이터 안의 0xFF는 FF00으로 바뀌어 있어 FFD9와 헷갈리지 않는다. */
function primaryImageEnd(b, sosOffset) {
  for (let i = sosOffset + 2; i + 1 < b.length; i++) {
    if (b[i] === 0xff && b[i + 1] === 0xd9) return i + 2
  }
  return -1
}

/** MPF 세그먼트를 빼고 주 이미지(EOI까지)만 남긴 새 JPEG 바이트. 실패하면 null. */
export function stripToPrimaryJpeg(b, header) {
  const end = primaryImageEnd(b, header.sosOffset)
  if (end < 0) return null
  const parts = []
  let cursor = 0
  for (const seg of header.mpfSegments) {
    parts.push(b.subarray(cursor, seg.start))
    cursor = seg.end
  }
  parts.push(b.subarray(cursor, end))
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

function checkServerLimits(bytes, width, height) {
  if (bytes > SERVER_MAX_BYTES) throw new PrepareError('10MB 이하 이미지를 선택해 주세요.')
  if (Math.min(width, height) < SERVER_MIN_SIDE) {
    throw new PrepareError('이미지가 너무 작습니다. 가로·세로 32px 이상인 이미지를 선택해 주세요.')
  }
  if (width * height > SERVER_MAX_PIXELS) {
    throw new PrepareError('이미지가 2,500만 화소를 넘어 분석할 수 없습니다. 해상도를 줄인 사진으로 다시 시도해 주세요.')
  }
}

/**
 * 업로드할 파일을 정한다. 반환: { file, converted }.
 * - JPEG가 아니거나(PNG·WebP 등), 서버가 JPEG로 여는 JPEG면 원본 File 그대로 (converted=false).
 * - MPO로 열릴 JPEG만 주 이미지만 남긴 새 File로 바꾼다 (converted=true). 원본 File은 바꾸지 않는다.
 * - 바꿔야 하는데 실패하면 PrepareError (원본을 그대로 보내지 않는다 — 서버가 400을 낼 것이므로).
 */
export async function prepareUpload(file) {
  const head = new Uint8Array(await file.slice(0, 3).arrayBuffer())
  if (head.length < 3 || head[0] !== 0xff || head[1] !== 0xd8 || head[2] !== 0xff) return { file, converted: false }

  const bytes = new Uint8Array(await file.arrayBuffer())
  const header = readJpegHeader(bytes)
  // 헤더를 못 읽은 JPEG는 지금까지처럼 서버 판단에 맡긴다(서버가 400으로 안내). MPF가 없으면 원본 그대로.
  if (!needsConversion(header)) return { file, converted: false }

  const out = stripToPrimaryJpeg(bytes, header)
  const check = out && readJpegHeader(out)
  // 결과 검증: JPEG 시작·끝, 해상도 동일, MPF 없음
  const ok =
    check &&
    check.mpf === null &&
    check.width === header.width &&
    check.height === header.height &&
    out[out.length - 2] === 0xff &&
    out[out.length - 1] === 0xd9
  if (!ok) throw new PrepareError(CONVERT_FAILED)

  checkServerLimits(out.length, check.width, check.height)
  const name = file.name.replace(/\.[^.]*$/, '') + '.jpg'
  return {
    file: new File([out], name, { type: 'image/jpeg', lastModified: file.lastModified }),
    converted: true,
    width: check.width,
    height: check.height,
    bytesBefore: file.size,
    bytesAfter: out.length,
  }
}
