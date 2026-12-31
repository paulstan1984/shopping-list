import assert from 'node:assert/strict';
import test from 'node:test';
import { createNativeSpeechRecognition } from '../public/native-voice.js';

function fakePlugin() {
  const listeners = new Map();
  const calls = [];
  return {
    listeners,
    calls,
    async addListener(name, callback) {
      listeners.set(name, callback);
      return { async remove() { listeners.delete(name); } };
    },
    async start(options) { calls.push(['start', options]); },
    async stop() { calls.push(['stop']); },
    async abort() { calls.push(['abort']); },
  };
}

test('native recognition forwards results and errors and releases listeners', async () => {
  const plugin = fakePlugin();
  const Recognition = createNativeSpeechRecognition(plugin);
  const recognition = new Recognition();
  recognition.lang = 'ro-RO';
  const events = [];
  recognition.onresult = ({ results }) => events.push(results[0][0].transcript);
  recognition.onerror = ({ error }) => events.push(error);
  recognition.onend = () => events.push('end');

  await recognition.start();
  assert.deepEqual(plugin.calls, [['start', { language: 'ro-RO' }]]);
  plugin.listeners.get('result')({ text: 'două mere' });
  plugin.listeners.get('error')({ code: 'no-speech' });
  plugin.listeners.get('end')();
  await Promise.resolve();
  assert.deepEqual(events, ['două mere', 'no-speech', 'end']);
  assert.equal(plugin.listeners.size, 0);
});

test('stop requested during startup is sent after recognition starts', async () => {
  const plugin = fakePlugin();
  let release;
  plugin.start = async (options) => {
    plugin.calls.push(['start', options]);
    await new Promise((resolve) => { release = resolve; });
  };
  const Recognition = createNativeSpeechRecognition(plugin);
  const recognition = new Recognition();
  const started = recognition.start();
  while (!release) await new Promise((resolve) => setTimeout(resolve, 0));
  await recognition.stop();
  release();
  await started;
  assert.deepEqual(plugin.calls.map(([name]) => name), ['start', 'stop']);
});

test('aborting while startup is pending cancels it before another session starts', async () => {
  const plugin = fakePlugin();
  let release;
  let starts = 0;
  plugin.start = async () => {
    plugin.calls.push(['start', ++starts]);
    if (starts === 1) await new Promise((resolve) => { release = resolve; });
  };
  const Recognition = createNativeSpeechRecognition(plugin);
  const first = new Recognition();
  const started = first.start();
  while (!release) await new Promise((resolve) => setTimeout(resolve, 0));
  const aborted = first.abort();
  const second = new Recognition();
  const next = second.start();
  await Promise.resolve();
  assert.equal(starts, 1);
  release();
  await Promise.all([started, aborted, next]);
  assert.deepEqual(plugin.calls.map(([name]) => name), ['start', 'abort', 'abort', 'start']);
});

test('cancelling a pending permission request releases listeners without reporting an error', async () => {
  const plugin = fakePlugin();
  let rejectStart;
  plugin.start = () => new Promise((resolve, reject) => { rejectStart = reject; });
  plugin.abort = async () => { rejectStart(Object.assign(new Error('Cancelled'), { code: 'aborted' })); };
  const Recognition = createNativeSpeechRecognition(plugin);
  const recognition = new Recognition();
  const started = recognition.start();
  while (!rejectStart) await new Promise((resolve) => setTimeout(resolve, 0));
  await Promise.all([started, recognition.abort()]);
  assert.equal(plugin.listeners.size, 0);
});

test('a rejected native start is reported and releases listeners', async () => {
  const plugin = fakePlugin();
  const error = Object.assign(new Error('Permission denied'), { code: 'not-allowed' });
  plugin.start = async () => { throw error; };
  const Recognition = createNativeSpeechRecognition(plugin);
  await assert.rejects(new Recognition().start(), error);
  assert.equal(plugin.listeners.size, 0);
});
