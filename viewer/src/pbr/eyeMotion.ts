// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 KeenTools. Adapted for local morph buffers and separate mesh transforms.
import * as THREE from 'three'

/** The largest eigenvalue's eigenvector of a symmetric 4×4 matrix (cyclic Jacobi). */
function dominantEigenvector(matrix: number[][]) {
  const a = matrix.map((row) => row.slice());
  const v = [0, 1, 2, 3].map((row) => [0, 1, 2, 3].map((column): number => (row === column ? 1 : 0)));
  for (let sweep = 0; sweep < 64; sweep++) {
    let off = 0;
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) off += a[p]![q]! ** 2;
    if (off < 1e-30) break;
    for (let p = 0; p < 4; p++) {
      for (let q = p + 1; q < 4; q++) {
        const apq = a[p]![q]!;
        if (Math.abs(apq) < 1e-300) continue;
        const theta = (a[q]![q]! - a[p]![p]!) / (2 * apq);
        const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < 4; k++) {
          const [akp, akq] = [a[k]![p]!, a[k]![q]!];
          a[k]![p] = c * akp - s * akq;
          a[k]![q] = s * akp + c * akq;
        }
        for (let k = 0; k < 4; k++) {
          const [apk, aqk] = [a[p]![k]!, a[q]![k]!];
          a[p]![k] = c * apk - s * aqk;
          a[q]![k] = s * apk + c * aqk;
        }
        for (let k = 0; k < 4; k++) {
          const [vkp, vkq] = [v[k]![p]!, v[k]![q]!];
          v[k]![p] = c * vkp - s * vkq;
          v[k]![q] = s * vkp + c * vkq;
        }
      }
    }
  }
  let best = 0;
  for (let i = 1; i < 4; i++) if (a[i]![i]! > a[best]![best]!) best = i;
  return v.map((row) => row[best]!);
}

// Least-squares rigid fit from rest positions to one relative glTF target.
// Horn's quaternion formulation always returns a proper rotation. Read
// the two packed arrays directly to avoid two temporary vertex copies.
export function fitEyeMotion(rest: Float32Array, delta: Float32Array) {
  const count = rest.length / 3;
  const centerFrom = [0, 0, 0];
  const centerTo = [0, 0, 0];
  for (let i = 0; i < rest.length; i++) {
    centerFrom[i % 3] += rest[i] / count;
    centerTo[i % 3] += (rest[i] + delta[i]) / count;
  }
  const s = new Float64Array(9);
  for (let i = 0; i < rest.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = rest[i+j] - centerFrom[j];
      for (let k = 0; k < 3; k++) s[3*j + k] += a * (rest[i+k] + delta[i+k] - centerTo[k]);
    }
  }
  const [xx, xy, xz, yx, yy, yz, zx, zy, zz] = s;
  const [w, x, y, z] = dominantEigenvector([
    [xx + yy + zz, yz - zy, zx - xz, xy - yx],
    [yz - zy, xx - yy - zz, xy + yx, zx + xz],
    [zx - xz, xy + yx, -xx + yy - zz, yz + zy],
    [xy - yx, zx + xz, yz + zy, -xx - yy + zz],
  ]);
  const rotation = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion(x, y, z, w).normalize());
  const [fx, fy, fz] = centerFrom;
  const [tx, ty, tz] = centerTo;
  return new THREE.Matrix4()
    .makeTranslation(tx, ty, tz)
    .multiply(rotation)
    .multiply(new THREE.Matrix4().makeTranslation(-fx, -fy, -fz));
}
