// SPDX-License-Identifier: Apache-2.0
// Headless Linux runners often compile shaders and draw entirely on the CPU.
// These bounds apply to the test driver only. The widget's own deadlines,
// sample durations and idle-frame assertions remain independent.
const linux = process.platform === 'linux'
export const interactionTimeout = linux ? 30_000 : 10_000
export const scenarioTimeout = linux ? 120_000 : 60_000
