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
  roomPlayerSchema,
  serverMessageSchema,
} from './messages.ts';

const readClientMessage = (text: string) => read(clientMessageSchema, text, MAX_CLIENT_BYTES);

/** The values of a field in the example messages, without repeats. */
const used = (messages: object[], field: string) =>
  new Set(messages.map((message) => Object.entries(message).find(([key]) => key === field)?.[1]));
/** Each message type's fields, as "type.field". */
const fields = (schema: typeof clientMessageSchema | typeof serverMessageSchema) =>
  schema.options.flatMap(({ shape }) =>
    Object.keys(shape).map((field) => `${shape.type.value}.${field}`),
  );
const usedFields = (messages: { type: string }[]) =>
  messages.flatMap((message) => Object.keys(message).map((field) => `${message.type}.${field}`));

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
  expect(new Set(usedFields(client))).toEqual(new Set(fields(clientMessageSchema)));
  expect(new Set(usedFields(server))).toEqual(new Set(fields(serverMessageSchema)));
  const rooms = server.filter(({ type }) => type === 'room');
  const players = rooms.flatMap(({ players }) => players?.map((player) => Object.keys(player)));
  expect(new Set(players.flat())).toEqual(new Set(Object.keys(roomPlayerSchema.shape)));
  expect(used(client, 'avatar')).toEqual(new Set([undefined, ...avatarSchema.options]));
  const actions = client.filter(({ type }) => type === 'avatarAction');
  expect(used(actions, 'action')).toEqual(new Set(avatarActionSchema.options));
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

test('names that only the server allows are accepted from it', () => {
  // Newer versions of Unicode call U+1ACF a mark, which can't come first. The server's doesn't yet.
  const names = ['\u1acfEve', '🦖'.repeat(12)];
  for (const name of names) {
    const room = {
      type: 'room',
      seat: 0,
      players: [{ name, avatar: 'fox', connected: true, holdsSeat: true }],
      watchers: [{ name }],
      host: 0,
      variant: 'r-y-g-b-p',
      setting: 'river',
    };
    expect(readServerMessage(JSON.stringify(room))).toStrictEqual(room);
    const start = examples.server.find(({ type }) => type === 'gameStarted');
    const renamed = { ...start, players: [name, 'Ben'] };
    expect(readServerMessage(JSON.stringify(renamed))).toStrictEqual(renamed);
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
