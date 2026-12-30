/**
 * Deterministic BigNum represented as normalized base-10 (mantissa, exponent):
 * - Zero is canonically (0, 0).
 * - Non-zero values satisfy 1 <= |mantissa| < 10 and MIN_EXP <= exponent <= MAX_EXP.
 * - Never emits NaN or Infinity; overflows saturate cleanly.
 */

export interface BigNum {
  m: number;
  e: number;
}

export const BIGNUM_MAX_EXP = 1_000_000_000;
export const BIGNUM_MIN_EXP = -1_000_000_000;
const POW10_TABLE: readonly number[] = [
  1, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16,
];

function pow10(n: number): number {
  if (n >= 0 && n < POW10_TABLE.length) return POW10_TABLE[n]!;
  return Math.pow(10, n);
}

export function bigZero(out: BigNum = { m: 0, e: 0 }): BigNum {
  out.m = 0;
  out.e = 0;
  return out;
}

export function bigNormalize(m: number, e: number, out: BigNum = { m: 0, e: 0 }): BigNum {
  if (!Number.isFinite(m) || !Number.isFinite(e) || m === 0) {
    out.m = 0;
    out.e = 0;
    return out;
  }
  let sign = 1;
  let absM = m;
  if (absM < 0) {
    sign = -1;
    absM = -absM;
  }
  let exp = Math.trunc(e);
  if (absM >= 10 || absM < 1) {
    // Pre-scale subnormal or extreme floats so pow10(shift) never underflows to 0 or overflows to Infinity
    if (absM < 1e-300) {
      absM *= 1e300;
      exp -= 300;
    } else if (absM > 1e300) {
      absM *= 1e-300;
      exp += 300;
    }
    const shift = Math.floor(Math.log10(absM));
    absM /= pow10(shift);
    exp += shift;
    if (absM >= 10) {
      absM *= 0.1;
      exp += 1;
    } else if (absM < 1) {
      absM *= 10;
      exp -= 1;
    }
  }
  if (exp > BIGNUM_MAX_EXP) {
    out.m = sign * 9.999999999999;
    out.e = BIGNUM_MAX_EXP;
    return out;
  }
  if (exp < BIGNUM_MIN_EXP) {
    out.m = 0;
    out.e = 0;
    return out;
  }
  out.m = sign * absM;
  out.e = exp;
  return out;
}

export function bigFromNumber(value: number, out: BigNum = { m: 0, e: 0 }): BigNum {
  if (!Number.isFinite(value) || value === 0) return bigZero(out);
  return bigNormalize(value, 0, out);
}

export function bigToNumber(m: number, e: number): number {
  if (m === 0) return 0;
  if (e > 307) return m > 0 ? 1e307 : -1e307;
  if (e < -307) return 0;
  return m * Math.pow(10, e);
}

export function bigAdd(am: number, ae: number, bm: number, be: number, out: BigNum): BigNum {
  if (am === 0) return bigNormalize(bm, be, out);
  if (bm === 0) return bigNormalize(am, ae, out);
  if (ae < be) {
    const tm = am; const te = ae;
    am = bm; ae = be;
    bm = tm; be = te;
  }
  const diff = ae - be;
  if (diff > 16) {
    out.m = am;
    out.e = ae;
    return out;
  }
  return bigNormalize(am + bm / pow10(diff), ae, out);
}

export function bigSub(am: number, ae: number, bm: number, be: number, out: BigNum): BigNum {
  return bigAdd(am, ae, -bm, be, out);
}

export function bigMul(am: number, ae: number, bm: number, be: number, out: BigNum): BigNum {
  if (am === 0 || bm === 0) return bigZero(out);
  return bigNormalize(am * bm, ae + be, out);
}

export function bigMulScalar(am: number, ae: number, scalar: number, out: BigNum): BigNum {
  if (am === 0 || !Number.isFinite(scalar) || scalar === 0) return bigZero(out);
  return bigNormalize(am * scalar, ae, out);
}

export function bigDiv(am: number, ae: number, bm: number, be: number, out: BigNum): BigNum {
  if (am === 0 || bm === 0) return bigZero(out);
  return bigNormalize(am / bm, ae - be, out);
}

export function bigCompare(am: number, ae: number, bm: number, be: number): -1 | 0 | 1 {
  const sa = am === 0 ? 0 : am > 0 ? 1 : -1;
  const sb = bm === 0 ? 0 : bm > 0 ? 1 : -1;
  if (sa !== sb) return sa < sb ? -1 : 1;
  if (sa === 0) return 0;
  if (ae !== be) {
    const gt = ae > be ? 1 : -1;
    return (sa > 0 ? gt : -gt) as -1 | 1;
  }
  if (am === bm) return 0;
  return am > bm ? 1 : -1;
}

export function bigRatio01(am: number, ae: number, bm: number, be: number): number {
  if (am <= 0 || bm <= 0) return 0;
  const diff = ae - be;
  if (diff > 6) return 1;
  if (diff < -12) return 0;
  const v = (am / bm) * pow10(diff);
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

export function bigPowBase(base: number, power: number, out: BigNum = { m: 0, e: 0 }): BigNum {
  if (base <= 0) return bigZero(out);
  const log10Val = power * Math.log10(base);
  const exp = Math.floor(log10Val);
  const frac = log10Val - exp;
  return bigNormalize(Math.pow(10, frac), exp, out);
}

const SUFFIXES = ['', 'K', 'M', 'B', 'T', 'Qa', 'Qi', 'Sx', 'Sp', 'Oc', 'No', 'Dc'];

export function formatBigNum(m: number, e: number): string {
  if (m === 0) return '0';
  const sign = m < 0 ? '-' : '';
  const absM = Math.abs(m);
  if (e < 0) {
    const n = bigToNumber(absM, e);
    return `${sign}${n < 0.01 ? n.toExponential(1) : n.toFixed(2)}`;
  }
  if (e < 4) {
    return `${sign}${Math.round(absM * pow10(e))}`;
  }
  let group = Math.floor(e / 3);
  if (group < SUFFIXES.length) {
    const rem = e - group * 3;
    let val = absM * pow10(rem);
    let digits = val >= 100 ? 0 : val >= 10 ? 1 : 2;
    let formatted = val.toFixed(digits);
    if (Number(formatted) >= 1000) {
      group += 1;
      if (group < SUFFIXES.length) {
        val = 1;
        digits = 2;
        formatted = val.toFixed(digits);
      } else {
        return `${sign}1.00e${group * 3}`;
      }
    }
    return `${sign}${formatted}${SUFFIXES[group]}`;
  }
  return `${sign}${absM.toFixed(2)}e${e}`;
}
