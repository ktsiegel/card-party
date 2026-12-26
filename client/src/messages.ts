// Every message between the browser and the server. server/src/messages.rs has the same types and
// explains them, and messages/examples.json keeps the two the same.

import './zod-setup.ts';
import {
  cardOrderSchema,
  clueSchema,
  gameEventSchema,
  MAX_PLAYERS,
  MIN_PLAYERS,
  playerIndexSchema,
  variantRulesSchema,
} from '@hanabi-live/game';
import * as z from 'zod';

const VERSION = 1;
export const MAX_WATCHERS = 5;
export const MAX_CLIENT_BYTES = 1024;
/** The longest of 2,240 random games had 17 KB of events. */
export const MAX_SERVER_BYTES = 64 * 1024;

/**
 * Trim what the player typed before checking it with this. `Cs` is half an emoji, which an input's
 * `maxlength` can leave behind.
 */
export const nameSchema = z
  .string()
  .regex(
    /^(?![ \p{M}])(?!.* $)(?!.*\p{M}{3})(?: |[^\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]){1,12}$/u,
  );
/**
 * A name from the server, which has already checked it. This must not use `nameSchema`: its result
 * for some characters depends on the browser's version of Unicode, and refusing one player's name
 * would lock everyone out of the room. 12 characters can have a `length` of 24.
 */
const receivedNameSchema = z.string().min(1).max(24);
/** Put what the player typed in capitals before checking it with this. */
export const roomCodeSchema = z.string().regex(/^[2-9A-HJKMNP-Z]{6}$/);
export const seatTokenSchema = z.string().regex(/^[0-9a-f]{32}$/);
const recipeSchema = z.string().regex(/^[a-z0-9._-]{1,100}$/);

export const avatarSchema = z.enum([
  'penguin',
  'bear',
  'bunny',
  'dog',
  'reindeer',
  'tRex',
  'hippo',
  'sheep',
  'fox',
  'cow',
]);
export const hatSchema = z.enum(['party', 'earmuffs', 'crown', 'cowboy', 'cap', 'beanie', 'wizard', 'flowers', 'newYear', 'bow', 'tiara', 'fireworks', 'skiGoggles', 'sunglasses', 'heartGlasses', 'visor', 'propeller', 'snowman', 'duck']);
export type Hat = z.infer<typeof hatSchema>;
export const settingSchema = z.enum(['nightLake', 'river', 'rave', 'snow', 'gym']);
export type Avatar = z.infer<typeof avatarSchema>;
export const avatarActionSchema = z.enum(['nope', 'yay', 'golf', 'sob', 'wave', 'hmm', 'floss', 'angry', 'sweat', 'facepalm', 'gangnam', 'spin', 'macarena', 'twerk', 'curls', 'lunge', 'press', 'deadlift', 'squat', 'flex']);
export type AvatarAction = z.infer<typeof avatarActionSchema>;

// The rules package doesn't export hanabi-live's own schema for this.
const playerActionSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('play'), order: cardOrderSchema }),
  z.strictObject({ type: z.literal('discard'), order: cardOrderSchema }),
  z.strictObject({ type: z.literal('clue'), receiverIndex: playerIndexSchema, clue: clueSchema }),
]);

export const clientMessageSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('createRoom'), name: nameSchema }),
  z.strictObject({ type: z.literal('joinRoom'), code: roomCodeSchema, name: nameSchema }),
  z.strictObject({ type: z.literal('reconnect'), token: seatTokenSchema }),
  z.strictObject({ type: z.literal('leaveRoom') }),
  z.strictObject({ type: z.literal('chooseAvatar'), avatar: avatarSchema }),
  z.strictObject({ type: z.literal('chooseHat'), hat: hatSchema.optional() }),
  z.strictObject({ type: z.literal('chooseVariant'), variant: recipeSchema }),
  z.strictObject({ type: z.literal('chooseSetting'), setting: settingSchema }),
  z.strictObject({ type: z.literal('startGame') }),
  z.strictObject({ type: z.literal('move'), game: z.uint32(), action: playerActionSchema }),
  z.strictObject({ type: z.literal('avatarAction'), action: avatarActionSchema }),
  z.strictObject({ type: z.literal('snowball'), to: playerIndexSchema }),
  z.strictObject({ type: z.literal('duck') }),
  z.strictObject({ type: z.literal('ding'), to: playerIndexSchema }),
  z.strictObject({ type: z.literal('restart'), game: z.uint32() }),
  z.strictObject({ type: z.literal('returnToLobby'), game: z.uint32() }),
  z.strictObject({ type: z.literal('removePlayer'), name: receivedNameSchema }),
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;

export const errorCodeSchema = z.enum([
  'invalidMessage',
  'invalidName',
  'nameTaken',
  'wrongCode',
  'roomFull',
  'serverFull',
  'gameAlreadyStarted',
  'tooManyAttempts',
  'seatNotFound',
  'openedElsewhere',
  'removed',
  'avatarTaken',
  'hostOnly',
  'unknownVariant',
  'notEnoughPlayers',
  'gameNotStarted',
  'notYourTurn',
  'illegalMove',
  'serverError',
]);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

const watcherSchema = z.strictObject({
  name: receivedNameSchema,
  avatar: avatarSchema.optional(),
  hat: hatSchema.optional(),
});

/** Exported for the tests. */
export const roomPlayerSchema = z.strictObject({
  name: receivedNameSchema,
  avatar: avatarSchema,
  hat: hatSchema.optional(),
  connected: z.boolean(),
  holdsSeat: z.boolean(),
});

export const serverMessageSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('hello'), version: z.literal(VERSION) }),
  z.strictObject({ type: z.literal('alive') }),
  z.strictObject({
    type: z.literal('joined'),
    code: roomCodeSchema,
    token: seatTokenSchema,
  }),
  z.strictObject({
    type: z.literal('room'),
    seat: playerIndexSchema.optional(),
    players: z.array(roomPlayerSchema).min(1).max(MAX_PLAYERS),
    watchers: z.array(watcherSchema).max(MAX_WATCHERS),
    watcher: z.int().min(0).max(MAX_WATCHERS - 1).optional(),
    host: playerIndexSchema,
    variant: recipeSchema,
    setting: settingSchema,
  }),
  z.strictObject({
    type: z.literal('gameStarted'),
    game: z.uint32(),
    variant: variantRulesSchema,
    players: z.array(receivedNameSchema).min(MIN_PLAYERS).max(MAX_PLAYERS),
    seat: playerIndexSchema.optional(),
    events: z.array(gameEventSchema),
  }),
  z.strictObject({ type: z.literal('gameEvents'), events: z.array(gameEventSchema) }),
  z.strictObject({ type: z.literal('turnTimes'), times: z.array(z.uint32()).min(MIN_PLAYERS).max(MAX_PLAYERS) }),
  z.strictObject({
    type: z.literal('avatarAction'),
    seat: playerIndexSchema,
    action: avatarActionSchema,
  }),
  z.strictObject({ type: z.literal('watcherAction'), name: receivedNameSchema, action: avatarActionSchema }),
  z.strictObject({ type: z.literal('snowball'), seat: playerIndexSchema, to: playerIndexSchema }),
  z.strictObject({ type: z.literal('duck'), seat: playerIndexSchema }),
  z.strictObject({ type: z.literal('dinged'), seat: playerIndexSchema, to: playerIndexSchema }),
  z.strictObject({ type: z.literal('restarted'), seat: playerIndexSchema }),
  z.strictObject({ type: z.literal('returnedToLobby'), seat: playerIndexSchema }),
  z.strictObject({
    type: z.literal('error'),
    code: errorCodeSchema,
    retryAfterSeconds: z.int().min(1).max(3600).optional(),
  }),
]);
export type ServerMessage = z.infer<typeof serverMessageSchema>;

/** Reads a message from the server. If this is undefined, the page is old: ask for a reload. */
export function readServerMessage(text: string): ServerMessage | undefined {
  return read(serverMessageSchema, text, MAX_SERVER_BYTES);
}

/** Exported for the tests. */
export function read<T>(schema: z.ZodType<T>, text: string, maxBytes: number): T | undefined {
  if (new TextEncoder().encode(text).length > maxBytes) {
    return undefined;
  }
  try {
    return schema.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined; // Not JSON.
  }
}
