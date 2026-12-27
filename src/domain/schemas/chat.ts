import { z } from 'zod'
import { Deal } from './statecraft'

/**
 * International Chat: the player's conversations with one or many
 * governments (sim/chat). Countries are only referred to by id; everything
 * about them is read from the world when it is needed. Part of the save.
 */
export const ChatAction = z.enum([
  'diplomatic', 'defense', 'partnership', 'ask_aid', 'offer_aid', 'meeting', 'deescalate', 'ceasefire', 'peace', 'guarantee', 'intelligence',
  'culture', 'infrastructure', 'summit', 'warning', 'state_visit', 'organization', 'sanctions', 'support',
])
export type ChatAction = z.infer<typeof ChatAction>

export const ChatSubject = z.enum(['war', 'crisis', 'sanctions', 'trade', 'climate', 'nuclear', 'arms', 'security', 'aid', 'border', 'energy', 'migration', 'health', 'terror', 'technology', 'general'])
export type ChatSubject = z.infer<typeof ChatSubject>

/** Something the player can do about a message with one click. */
export const ChatHint = z.object({
  kind: z.enum(['invite', 'action']),
  ids: z.array(z.string()),
  action: ChatAction.nullable(),
  form: z.string().nullable(),
  label: z.string(),
})
export type ChatHint = z.infer<typeof ChatHint>

export const ChatMessage = z.object({
  id: z.number().int(),
  turn: z.number().int(),
  /** A country, 'record' (something now in force) or 'note' (joined, left). */
  from: z.string(),
  /** Who it is meant for; empty: everyone in the conversation. */
  to: z.array(z.string()),
  replyTo: z.number().int().nullable(),
  text: z.string(),
  mood: z.enum(['agree', 'object', 'open']).nullable(),
  proposalId: z.string().nullable(),
  hint: ChatHint.nullable(),
})
export type ChatMessage = z.infer<typeof ChatMessage>

export const ChatAnswer = z.object({
  answer: z.enum(['pending', 'accept', 'reject', 'modify']),
  reason: z.string(),
  turn: z.number().int(),
  /** Pending: the round in which the government will answer. */
  due: z.number().int().nullable(),
  /** Modify: the terms it would sign. */
  counter: Deal.nullable(),
})
export type ChatAnswer = z.infer<typeof ChatAnswer>

export const ChatProposal = z.object({
  id: z.string(),
  action: ChatAction,
  /** Which kind of the action, e.g. 'trade' for an economic partnership. */
  form: z.string().nullable(),
  fromId: z.string(),
  toIds: z.array(z.string()),
  turn: z.number().int(),
  title: z.string(),
  usd: z.number().nullable(),
  /** The country (or war) it is about. */
  aboutId: z.string().nullable(),
  /** Name of an organization to be founded. */
  name: z.string().nullable(),
  answers: z.record(z.string(), ChatAnswer),
  status: z.enum(['open', 'done', 'failed']),
  result: z.string().nullable(),
})
export type ChatProposal = z.infer<typeof ChatProposal>

export const ChatTopic = z.object({ subject: ChatSubject, ids: z.array(z.string()), warId: z.string().nullable(), aim: z.enum(['calm', 'press', 'help']).nullable(), targetId: z.string().nullable(), turn: z.number().int() })
export type ChatTopic = z.infer<typeof ChatTopic>

/** Where a country stands on what is being discussed. */
export const ChatView = z.object({ view: z.enum(['for', 'against', 'open']), text: z.string(), turn: z.number().int(), subject: ChatSubject, ids: z.array(z.string()) })
export type ChatView = z.infer<typeof ChatView>

export const Chat = z.object({
  id: z.string(),
  title: z.string(),
  /** Made with several countries: everyone sees everything. */
  group: z.boolean(),
  /** The other governments (the player always takes part). */
  memberIds: z.array(z.string()),
  leftIds: z.array(z.string()),
  /** The country that opened it; the player's in most cases. */
  createdBy: z.string(),
  createdTurn: z.number().int(),
  lastTurn: z.number().int(),
  nextId: z.number().int(),
  messages: z.array(ChatMessage),
  proposals: z.array(ChatProposal),
  unread: z.number().int(),
  archived: z.boolean(),
  topic: ChatTopic.nullable(),
  views: z.record(z.string(), ChatView),
  blocs: z.array(z.object({ ids: z.array(z.string()), text: z.string(), turn: z.number().int() })),
  /** Governments that still want to say something next round. */
  queue: z.array(z.string()),
  /** Phrases and arguments already used, newest last. */
  said: z.array(z.string()),
  /** When something last happened here: "side|RUS", "clash|A|B", ... */
  marks: z.record(z.string(), z.number().int()),
  /** A government waits for the player to explain something. */
  asked: z.object({ by: z.string(), about: z.enum(['deployment', 'decision', 'border']), turn: z.number().int() }).nullable(),
})
export type Chat = z.infer<typeof Chat>
