import { expect, test } from 'vitest';
import examples from '../../messages/examples.json';
import {
  avatarActionSchema,
  avatarSchema,
  clientMessageSchema,
  errorCodeSchema,
  MAX_CLIENT_BYTES,
  MAX_SERVER_BYTES,
  nameSchema,
  read,
  readServerMessage,
  serverMessageSchema,
} from './messages.ts';

const readClientMessage = (text: string) => read(clientMessageSchema, text, MAX_CLIENT_BYTES);

/** The values of a field in the example messages, without repeats. */
const used = (messages: object[], field: string) =>
  new Set(messages.map((message) => Object.entries(message).find(([key]) => key === field)?.[1]));
const types = (schema: typeof clientMessageSchema | typeof serverMessageSchema) =>
  schema.options.map((option) => option.shape.type.value);

test('every example reads and writes back', () => {
  for (const message of examples.client) {
    expect(readClientMessage(JSON.stringify(message))).toStrictEqual(message);
  }
  for (const message of examples.server) {
    expect(readServerMessage(JSON.stringify(message))).toStrictEqual(message);
  }
});

test('nothing is without an example', () => {
  const { client, server } = examples;
  expect(used(client, 'type')).toEqual(new Set(types(clientMessageSchema)));
  expect(used(client, 'avatar')).toEqual(new Set([undefined, ...avatarSchema.options]));
  const actions = client.filter(({ type }) => type === 'avatarAction');
  expect(used(actions, 'action')).toEqual(new Set(avatarActionSchema.options));
  expect(used(server, 'type')).toEqual(new Set(types(serverMessageSchema)));
  const errors = server.filter(({ type }) => type === 'error');
  expect(used(errors, 'code')).toEqual(new Set(errorCodeSchema.options));
});

test('bad messages are refused', () => {
  for (const message of examples.badClient) {
    expect(readClientMessage(JSON.stringify(message)), JSON.stringify(message)).toBeUndefined();
  }
  for (const message of examples.badServer) {
    expect(readServerMessage(JSON.stringify(message)), JSON.stringify(message)).toBeUndefined();
  }
  for (const name of examples.badNames) {
    expect(nameSchema.safeParse(name).success, JSON.stringify(name)).toBe(false);
  }
  expect(nameSchema.safeParse('🦖'.slice(0, 1)).success).toBe(false);
  for (const text of ['', '{', 'null', '[]', '{"type":"hello","version":1} {}']) {
    expect(readServerMessage(text)).toBeUndefined();
  }
});

test('long messages are refused, counted in bytes', () => {
  const hello = '{"type":"hello","version":1}';
  expect(readServerMessage(hello.padEnd(MAX_SERVER_BYTES))).toBeDefined();
  expect(readServerMessage(hello.padEnd(MAX_SERVER_BYTES + 1))).toBeUndefined();
  // "é" is one character and two bytes.
  const create = '{"type":"createRoom","name":"é"}';
  expect(readClientMessage(create.padEnd(MAX_CLIENT_BYTES - 1))).toBeDefined();
  expect(readClientMessage(create.padEnd(MAX_CLIENT_BYTES))).toBeUndefined();
});
