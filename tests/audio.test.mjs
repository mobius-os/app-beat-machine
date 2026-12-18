import assert from 'node:assert/strict'
import test from 'node:test'

import { createBeatScheduler, createRecordingBuffer, findRecordingStart, TOTAL_BEATS } from '../audio.js'

const SAMPLE_RATE = 1000

function fakeContext() {
  return {
    sampleRate: SAMPLE_RATE,
    createBuffer(channels, length, sampleRate) {
      const data = new Float32Array(length)
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        getChannelData: () => data,
      }
    },
  }
}

test('findRecordingStart removes dead air and preserves a short pre-roll', () => {
  const data = new Float32Array(240)
  data.fill(0.5, 120)
  assert.equal(findRecordingStart(data, SAMPLE_RATE), 100)
})

test('findRecordingStart does not trim a soft recording it cannot classify safely', () => {
  const data = new Float32Array(120)
  data.fill(0.015, 60)
  assert.equal(findRecordingStart(data, SAMPLE_RATE), 0)
})

test('findRecordingStart keeps an immediate attack at the beginning', () => {
  const data = new Float32Array(120)
  data.fill(0.6, 0, 24)
  assert.equal(findRecordingStart(data, SAMPLE_RATE), 0)
})

test('createRecordingBuffer trims before allocating and normalizes the result', () => {
  const source = new Float32Array(220)
  source.fill(0.3, 100)
  const buffer = createRecordingBuffer(fakeContext(), [source], 8, SAMPLE_RATE)
  assert.equal(buffer.length, 136)
  assert.equal(buffer.sampleRate, SAMPLE_RATE)
  assert.ok(Math.abs(buffer.getChannelData(0)[16] - 0.9) < 1e-6)
})

function playback() {
  const hits = []
  const engine = {
    currentTime: 0,
    play(idx, buffer, when) {
      const hit = { idx, when, stopped: false, stop() { this.stopped = true } }
      hits.push(hit)
      return hit
    },
  }
  const beats = []
  const scheduler = createBeatScheduler(engine, beat => beats.push(beat))
  const grid = [new Array(TOTAL_BEATS).fill(true)]
  const tick = () => scheduler.tick(120, grid, [{ buffer: {} }])
  return { engine, hits, beats, tick, scheduler }
}

test('a late scheduler skips elapsed steps in phase rather than sounding them all at once', () => {
  const { engine, tick, hits, beats } = playback()
  tick()
  engine.currentTime = 60.25
  tick()
  assert.equal(hits.length, 2)
  assert.deepEqual(beats, [0, 2])
  assert.ok(Math.abs(hits[1].when - 60.3) < 1e-8)
  tick()
  assert.equal(hits.length, 2)
})

test('stop cancels only hits that have not started yet', () => {
  const { engine, tick, scheduler, hits } = playback()
  tick()
  engine.currentTime = 0.1
  tick()
  scheduler.stop()
  assert.deepEqual(hits.map(hit => hit.stopped), [false, true])
})

test('a slightly late wake-up still plays the step and keeps the original tempo', () => {
  const { engine, tick, hits, beats } = playback()
  tick()
  engine.currentTime = 0.18
  tick()
  engine.currentTime = 0.23
  tick()
  assert.deepEqual(beats, [0, 1, 2])
  assert.ok(Math.abs(hits[2].when - 0.3) < 1e-8)
})

test('after a long pause the current step is not dropped if it is only a few milliseconds late', () => {
  const { engine, tick, beats } = playback()
  tick()
  engine.currentTime = 60.31
  tick()
  assert.deepEqual(beats, [0, 2])
})
